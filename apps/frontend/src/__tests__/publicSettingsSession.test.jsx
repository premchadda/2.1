import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { it, expect, vi } from "vitest";
import { AuthProvider, useAuth } from "../shared/providers/AuthContext";
import {
  PUBLIC_SETTINGS_QUERY_KEY,
  usePublicSettings,
} from "../shared/hooks/usePublicSettings";

const { api } = vi.hoisted(() => ({ api: { get: vi.fn() } }));
vi.mock("../shared/lib/dataService", () => ({ api, apiClient: api }));
vi.mock("../shared/lib/api", () => ({ default: api }));
vi.mock("../shared/hooks/useWebSocket", () => ({
  useWebSocket: () => ({ isConnected: false, socket: null }),
}));

function FeatureState() {
  const { isFeatureEnabled } = usePublicSettings();
  return <span>{isFeatureEnabled("seoEnabled") ? "SEO on" : "SEO off"}</span>;
}

function Landing() {
  const { authResolved } = useAuth();
  return (
    <>
      <FeatureState />
      {authResolved && (
        <section aria-label="Resolved landing">
          <FeatureState />
        </section>
      )}
    </>
  );
}

it("reuses in-flight public settings on guest resolution while purging all other queries and mutations", async () => {
  localStorage.clear();
  sessionStorage.clear();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const privateKey = ["attempts"];
  // The exemption must be the exact public key, not a whole prefix.
  const privateSibling = [...PUBLIC_SETTINGS_QUERY_KEY, "private"];
  client.setQueryData(privateKey, { userId: "previous-learner" });
  client.setQueryData(privateSibling, { userId: "previous-learner" });
  client.getMutationCache().build(client, { mutationKey: ["save-private"] });

  let rejectSession;
  let completeSettings;
  api.get.mockImplementation((url) => {
    if (url === "/api/auth/me") {
      return new Promise((_, reject) => {
        rejectSession = reject;
      });
    }
    if (url === "/api/settings/public") {
      return new Promise((resolve) => {
        completeSettings = resolve;
      });
    }
    throw new Error(`Unexpected GET ${url}`);
  });

  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Landing />
      </AuthProvider>
    </QueryClientProvider>,
  );

  const settingsCalls = () =>
    api.get.mock.calls.filter(([url]) => url === "/api/settings/public");
  await waitFor(() => expect(settingsCalls()).toHaveLength(1));
  await act(async () =>
    rejectSession(Object.assign(new Error("Guest"), { status: 401 })),
  );
  expect(
    screen.getByRole("region", { name: "Resolved landing" }),
  ).toBeInTheDocument();
  expect(client.getQueryData(privateKey)).toBeUndefined();
  expect(client.getQueryData(privateSibling)).toBeUndefined();
  expect(client.getMutationCache().getAll()).toHaveLength(0);

  await act(async () =>
    completeSettings({ data: { data: { features: { seoEnabled: true } } } }),
  );
  await waitFor(() => expect(screen.getAllByText("SEO on")).toHaveLength(2));
  expect(settingsCalls()).toHaveLength(1);
});
