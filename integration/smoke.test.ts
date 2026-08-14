import * as assert from "node:assert";
import * as vscode from "vscode";

const EXTENSION_ID = "martinsoderstrom.vscode-text-as-notebook";

describe("extension host smoke", () => {
  it("finds and activates the extension (its hard jupyter dependency is installed)", async () => {
    const ext = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(ext, `extension ${EXTENSION_ID} not found in the host`);
    await ext.activate();
    assert.strictEqual(ext.isActive, true, "extension did not activate");
  });

  it("registers its commands", async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const id of [
      "textAsNotebook.openAsNotebook",
      "textAsNotebook.openAsText",
      "textAsNotebook.newPercentNotebook",
      "textAsNotebook.convertToIpynb",
    ]) {
      assert.ok(commands.includes(id), `command not registered: ${id}`);
    }
  });
});
