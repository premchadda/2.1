import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import FaqManager from "../notifications-comms/FaqManager";

const mocks = vi.hoisted(() => ({
  getFaqs: vi.fn(),
  createFaq: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../shared/lib/dataService.js", () => ({ adminAPI: mocks }));
vi.mock("react-hot-toast", () => ({
  default: mocks.toast,
  toast: mocks.toast,
}));
vi.mock("../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: vi.fn(),
}));

const list = (data) => ({ data: { success: true, data } });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getFaqs.mockResolvedValue(list([]));
});

it("submits a new FAQ only once and keeps the form until completion", async () => {
  let resolve;
  mocks.createFaq.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  render(<FaqManager />);
  fireEvent.click(await screen.findByRole("button", { name: "Add FAQ" }));
  const dialog = screen.getByRole("dialog", { name: "Add New FAQ" });
  fireEvent.change(within(dialog).getByLabelText(/Question/), {
    target: { value: "Fixture question" },
  });
  fireEvent.change(within(dialog).getByLabelText(/Answer/), {
    target: { value: "Fixture answer" },
  });
  const form = dialog.querySelector("form");
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(mocks.createFaq).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).toBeInTheDocument();
  await act(async () => {
    resolve({ data: { success: true } });
  });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
});

it("offers retry after FAQ load fails instead of showing an empty database", async () => {
  mocks.getFaqs
    .mockRejectedValueOnce(new Error("Fixture FAQ outage"))
    .mockResolvedValueOnce(
      list([
        {
          id: 1,
          question: "Existing FAQ",
          category: "general",
          isActive: true,
        },
      ]),
    );
  render(<FaqManager />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Fixture FAQ outage",
  );
  expect(screen.queryByText("No FAQs found")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Existing FAQ")).toBeInTheDocument();
});
