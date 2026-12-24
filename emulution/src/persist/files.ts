// Moving files in and out of the page.
type Saver = { save(f: { filename: string; data: Blob }): Promise<unknown> };
declare global { interface Window { claude?: { use(name: string): Promise<unknown> } } }

export const safeName = (s: string) => s.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "emulution";

export async function download(filename: string, data: Uint8Array | string, type = "application/octet-stream"): Promise<void> {
  const blob = new Blob([data as BlobPart], { type });
  if (window.claude?.use) { // hosted as a Claude artifact, where plain download links are blocked
    const saver = (await window.claude.use("downloads").catch(() => null)) as Saver | null;
    if (saver) { await saver.save({ filename, data: blob }); return; }
  }
  const a = document.createElement("a"), url = URL.createObjectURL(blob);
  a.href = url; a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20_000);
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((ok) => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = accept; i.hidden = true;
    i.onchange = () => { ok(i.files?.[0] ?? null); i.remove(); };
    i.oncancel = () => { ok(null); i.remove(); };
    document.body.append(i);
    i.click();
  });
}
