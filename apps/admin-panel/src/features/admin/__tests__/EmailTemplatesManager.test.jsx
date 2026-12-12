import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import EmailTemplatesManager from "../notifications-comms/EmailTemplatesManager";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../../../shared/lib/dataService", () => ({
  adminAPI: { apiClient: { get, post } },
}));

beforeEach(() => {
  get.mockReset().mockResolvedValue({ data: { data: [] } });
  post.mockReset().mockResolvedValue({
    data: { data: { id: 2, name: "Fixture template", subject: "Welcome" } },
  });
});

describe("Email Templates workflows", () => {
  it("opens the existing editor and creates a template from an empty list", async () => {
    render(<EmailTemplatesManager />);
    await screen.findByText("No email templates found");
    fireEvent.click(screen.getByRole("button", { name: "New Template" }));

    fireEvent.change(screen.getByRole("textbox", { name: "Template name" }), {
      target: { value: "Fixture template" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Email subject" }), {
      target: { value: "Welcome" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Email content (HTML supported)" }),
      { target: { value: "Hello" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Fixture template")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/admin/email-templates", {
      name: "Fixture template",
      type: "general",
      subject: "Welcome",
      body: "Hello",
      variables: [],
      enabled: true,
    });
    expect(screen.queryByRole("textbox", { name: "Template name" })).toBeNull();
  });

  it("refreshes without passing the React click event as an abort signal", async () => {
    render(<EmailTemplatesManager />);
    await screen.findByText("No email templates found");
    get.mockResolvedValueOnce({
      data: {
        data: [{ id: 3, name: "Refreshed template", subject: "Updated" }],
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh templates" }));

    expect(await screen.findByText("Refreshed template")).toBeInTheDocument();
    expect(get).toHaveBeenLastCalledWith("/admin/email-templates", {
      signal: undefined,
    });
  });
});
