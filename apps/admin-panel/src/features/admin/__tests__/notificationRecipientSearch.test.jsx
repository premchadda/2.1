import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import NotificationsManager from "../notifications-comms/NotificationsManager";
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../../../shared/lib/dataService.js", () => ({ apiClient: mocks }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockImplementation(async (url, config) => ({
    data:
      url === "/admin/users"
        ? {
            success: true,
            data:
              config?.params?.search === "remote"
                ? [
                    {
                      id: 800,
                      name: "Remote recipient",
                      email: "remote@example.invalid",
                    },
                  ]
                : [],
          }
        : { success: true, pagination: { total: 0 }, data: [] },
  }));
  mocks.post.mockResolvedValue({ data: { success: true } });
});
it("loads only notification records until a recipient is searched, and renders remote results", async () => {
  render(<NotificationsManager />);
  await screen.findByRole("button", { name: "Send Notification" });
  expect(mocks.get.mock.calls.some(([path]) => path === "/admin/users")).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send Notification" }));
  const input = screen.getByRole("textbox", { name: "Search recipient user" });
  fireEvent.change(input, { target: { value: "rem" } });
  fireEvent.change(input, { target: { value: "remote" } });
  const recipient = await screen.findByRole("option", {
    name: /Remote recipient/,
  });
  expect(
    mocks.get.mock.calls.filter(([path]) => path === "/admin/users"),
  ).toHaveLength(1);
  fireEvent.click(recipient);
  expect(screen.getByText("Selected ID: 800")).toBeInTheDocument();
  expect(input).toHaveValue("Remote recipient");
  expect(mocks.post).not.toHaveBeenCalled();
});

it("ignores obsolete lookup responses and sends only the selected numeric recipient", async () => {
  let finishOld;
  mocks.get.mockImplementation(async (url, config) => {
    if (url !== "/admin/users")
      return { data: { success: true, pagination: { total: 0 }, data: [] } };
    if (config.params.search === "old")
      return new Promise((resolve) => {
        finishOld = resolve;
      });
    return {
      data: { success: true, data: [{ id: 900, name: "New recipient" }] },
    };
  });
  render(<NotificationsManager />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Send Notification" }),
  );
  const input = screen.getByRole("textbox", { name: "Search recipient user" });
  fireEvent.change(input, { target: { value: "old" } });
  await waitFor(() => expect(finishOld).toBeTypeOf("function"));
  fireEvent.change(input, { target: { value: "new" } });
  const recipient = await screen.findByRole("option", {
    name: /New recipient/,
  });
  finishOld({
    data: { success: true, data: [{ id: 899, name: "Old recipient" }] },
  });
  await waitFor(() =>
    expect(screen.queryByText("Old recipient")).not.toBeInTheDocument(),
  );
  fireEvent.click(recipient);
  fireEvent.change(screen.getByPlaceholderText("Enter notification title"), {
    target: { value: "Fixture title" },
  });
  fireEvent.change(screen.getByPlaceholderText("Enter notification message"), {
    target: { value: "Fixture message" },
  });
  fireEvent.change(input, { target: { value: "unselected name" } });
  expect(
    screen.getByRole("dialog").querySelector("button[type=submit]"),
  ).toBeDisabled();
  expect(mocks.post).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "900" } });
  fireEvent.click(
    screen.getByRole("dialog").querySelector("button[type=submit]"),
  );
  await waitFor(() =>
    expect(mocks.post).toHaveBeenCalledWith(
      "/admin/notifications",
      expect.objectContaining({ userId: "900" }),
    ),
  );
});
