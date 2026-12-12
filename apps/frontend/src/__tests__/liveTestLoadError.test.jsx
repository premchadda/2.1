import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { AxiosError, CanceledError } from "axios";
import { afterEach, expect, it } from "vitest";
import { apiClient } from "../shared/lib/apiClient";
import LiveTestInterface from "../pages/tests/LiveTestInterface";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
});

const failure = (config, message) =>
  new AxiosError(message, "ERR_BAD_REQUEST", config, undefined, {
    data: { message },
    status: 404,
    statusText: "Not Found",
    headers: {},
    config,
  });

const openLiveTest = () => {
  const client = new QueryClient();
  const view = render(
    <HelmetProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter
          initialEntries={["/live-tests/1"]}
          future={ROUTER_FUTURE_FLAGS}
        >
          <Link to="/live-tests/2">Change live test</Link>
          <Routes>
            <Route
              path="/live-tests/:liveTestId"
              element={<LiveTestInterface />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  return () => {
    view.unmount();
    client.clear();
  };
};

it("renders the API error rather than throwing on the real Axios instance", async () => {
  apiClient.defaults.adapter = async (config) => {
    throw failure(config, "This live test is not available.");
  };
  const close = openLiveTest();
  try {
    expect(
      await screen.findByText("This live test is not available."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Live Tests" }),
    ).toHaveAttribute("href", "/live-tests");
  } finally {
    close();
  }
});

it("keeps the new route loading when the previous test requests abort", async () => {
  let oldRequests = 0;
  let currentRequests = 0;
  let aborts = 0;
  apiClient.defaults.adapter = (config) =>
    new Promise((_resolve, reject) => {
      if (config.url.includes("/live-tests/1")) {
        oldRequests++;
        config.signal.addEventListener(
          "abort",
          () => {
            aborts++;
            reject(new CanceledError("aborted previous route", config));
          },
          { once: true },
        );
      } else {
        currentRequests++;
      }
    });
  const close = openLiveTest();
  try {
    await waitFor(() => expect(oldRequests).toBe(2));
    fireEvent.click(screen.getByRole("link", { name: "Change live test" }));
    await waitFor(() => {
      expect(aborts).toBe(2);
      expect(currentRequests).toBe(2);
    });
    expect(
      screen.getByRole("status", { name: "Loading live test" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("aborted previous route"),
    ).not.toBeInTheDocument();
  } finally {
    close();
  }
});
