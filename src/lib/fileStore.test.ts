import { describe, expect, it } from "vitest";
import { buildProxyRequest } from "./buildProxyRequest";
import {
  FileError,
  attachFileData,
  hasFile,
  namedFileRef,
  putBlob,
  toBase64,
} from "./fileStore";
import type { FileRef, KeyValue } from "./types";
import { newRequest } from "./utils";

const ref = (id: string, name = "a.png", type = "image/png"): FileRef => ({
  id,
  name,
  size: 3,
  type,
});

const fileRow = (key: string, file?: FileRef): KeyValue => ({
  id: key,
  key,
  value: "",
  enabled: true,
  type: "file",
  file,
});

describe("file bodies (#27)", () => {
  it("builds form-data file fields and binary bodies", () => {
    const form = buildProxyRequest(
      newRequest({
        method: "POST",
        body: {
          ...newRequest().body,
          mode: "form-data",
          formData: [
            { id: "t", key: "name", value: "Ada", enabled: true },
            fileRow("{{field}}", ref("f1")),
            fileRow("nofile"),
          ],
        },
      }),
      { field: "avatar" },
    );
    expect(form.body).toEqual({
      type: "form-data",
      fields: [["name", "Ada"]],
      files: [
        {
          name: "avatar",
          filename: "a.png",
          contentType: "image/png",
          fileId: "f1",
        },
      ],
    });

    const bin = buildProxyRequest(
      newRequest({
        method: "PUT",
        body: {
          ...newRequest().body,
          mode: "binary",
          binary: ref("f2", "x", ""),
        },
      }),
    );
    expect(bin.body).toMatchObject({ type: "binary", file: { fileId: "f2" } });
    expect(bin.headers).toContainEqual([
      "Content-Type",
      "application/octet-stream",
    ]);
  });

  it("adds file bytes before sending, or says to choose the file again", async () => {
    putBlob("f3", new Blob([new Uint8Array([1, 2, 3])]));
    expect(hasFile(ref("f3"))).toBe(true);
    const r = buildProxyRequest(
      newRequest({
        method: "PUT",
        body: { ...newRequest().body, mode: "binary", binary: ref("f3") },
      }),
    );
    const sent = await attachFileData(r);
    expect(sent.body?.type === "binary" && sent.body.file.base64).toBe(
      toBase64(new Uint8Array([1, 2, 3])),
    );

    const gone = namedFileRef("C:\\\\files\\\\photo.png");
    expect(gone.name).toBe("photo.png");
    expect(hasFile(gone)).toBe(false);
    const missing = buildProxyRequest(
      newRequest({
        method: "PUT",
        body: { ...newRequest().body, mode: "binary", binary: gone },
      }),
    );
    await expect(attachFileData(missing)).rejects.toBeInstanceOf(FileError);
    await expect(attachFileData(missing)).rejects.toThrow(
      'Choose "photo.png" again',
    );
  });

  it("encodes big files in chunks", () => {
    const big = new Uint8Array(100_000).fill(65);
    expect(atob(toBase64(big)).length).toBe(100_000);
  });
});
