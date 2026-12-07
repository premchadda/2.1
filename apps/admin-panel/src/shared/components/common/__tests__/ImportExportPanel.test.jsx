import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ImportExportPanel, { ImportAction } from "../ImportExportPanel";
import { downloadText } from "../../../utils/downloadText";

it("runs the chosen export and disables a pending import", () => {
  const exportJson = vi.fn();
  const importJson = vi.fn();
  const actions = [{ label: "Download backup", onExport: exportJson }];
  const { rerender } = render(
    <ImportExportPanel title="Category backup" exportActions={actions}>
      <ImportAction onClick={importJson}>Import category tree</ImportAction>
    </ImportExportPanel>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Download backup" }));
  fireEvent.click(screen.getByRole("button", { name: "Import category tree" }));
  expect(exportJson).toHaveBeenCalledOnce();
  expect(importJson).toHaveBeenCalledOnce();

  rerender(
    <ImportExportPanel title="Category backup" exportActions={actions}>
      <ImportAction onClick={importJson} busy>
        Import category tree
      </ImportAction>
    </ImportExportPanel>,
  );
  expect(screen.getByRole("button", { name: "Importing…" })).toBeDisabled();
});

it("uses the given export filename and cleans up the download URL", () => {
  vi.useFakeTimers();
  const create = vi
    .spyOn(URL, "createObjectURL")
    .mockReturnValue("blob:export");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function () {
      expect(this.download).toBe("hierarchy.json");
      expect(this.href).toBe("blob:export");
      expect(this.isConnected).toBe(true);
    });
  try {
    downloadText("hierarchy.json", '{"count":1}', "application/json");
    expect(create.mock.calls[0][0].type).toBe("application/json");
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector("a[download]")).toBeNull();
    vi.runOnlyPendingTimers();
    expect(revoke).toHaveBeenCalledWith("blob:export");
  } finally {
    create.mockRestore();
    revoke.mockRestore();
    click.mockRestore();
    vi.useRealTimers();
  }
});
