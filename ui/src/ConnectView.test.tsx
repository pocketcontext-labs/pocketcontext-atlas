import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ConnectView, {
  CURSOR_CALLBACK_URI,
  SKILL_COMMAND,
} from "./ConnectView";
import { api } from "./api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ConnectView", () => {
  it("renders remote MCP endpoint, connected apps, and redirect exceptions in MCP mode", async () => {
    vi.spyOn(api, "connection").mockResolvedValue({
      kind: "mcp",
      url: "https://atlas.example.com/mcp",
    });
    vi.spyOn(api, "connectedApps").mockResolvedValue([
      { id: "grant-1", name: "Claude Desktop", created: 1700000000 },
    ]);
    const revokeSpy = vi.spyOn(api, "revokeConnectedApp").mockResolvedValue();
    vi.spyOn(api, "readMCPRedirectExceptions").mockResolvedValue({
      mcp_redirect_exceptions: [],
      revision: 1,
    });
    const updateSpy = vi
      .spyOn(api, "updateMCPRedirectExceptions")
      .mockResolvedValue({
        mcp_redirect_exceptions: [CURSOR_CALLBACK_URI],
        revision: 2,
      });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<ConnectView />);

    expect(
      await screen.findByText("https://atlas.example.com/mcp"),
    ).toBeTruthy();
    expect(await screen.findByText("Claude Desktop")).toBeTruthy();

    // Toggle Cursor desktop redirect exception on.
    const cursorToggle = await screen.findByRole("switch", {
      name: "Allow Cursor desktop",
    });
    fireEvent.click(cursorToggle);
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith([CURSOR_CALLBACK_URI], 1);
    });

    // Disconnect an authorized client.
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith("grant-1");
    });
  });

  it("renders local CLI skill command when remote MCP is not enabled", async () => {
    vi.spyOn(api, "connection").mockResolvedValue({ kind: "local" });

    render(<ConnectView />);

    expect(await screen.findByText(SKILL_COMMAND)).toBeTruthy();
    expect(screen.queryByText("Connected apps")).toBeNull();
  });

  it("shows retry state if connection probe fails", async () => {
    const connSpy = vi
      .spyOn(api, "connection")
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ kind: "local" });

    render(<ConnectView />);

    expect(
      await screen.findByText(
        "Could not check whether remote MCP is enabled on this server.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(SKILL_COMMAND)).toBeTruthy();
    expect(connSpy).toHaveBeenCalledTimes(2);
  });
});
