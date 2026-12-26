/**
 * High-z-index centered 4-digit PIN modal for downloading the full FreeMilk ustar TAR.
 * Guaranteed visible on top of any active menu container (z-index: 99999).
 */
import { TarPinGate } from "./tarPinGate";

export function openTarPinModal(onDownloadTar: () => string): void {
  const existing = document.getElementById("tar-pin-modal");
  if (existing) existing.remove();

  const gate = new TarPinGate();
  const backdrop = document.createElement("div");
  backdrop.id = "tar-pin-modal";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:99999;display:grid;place-items:center;padding:16px;" +
    "background:rgba(3,7,11,0.82);backdrop-filter:blur(4px);font-family:system-ui,-apple-system,sans-serif;";

  const card = document.createElement("div");
  card.id = "tar-pin-card";
  card.style.cssText =
    "width:320px;max-width:92vw;max-height:92dvh;overflow-y:auto;padding:18px 20px;border-radius:12px;" +
    "background:#0a151d;border:1.5px solid #d5ae58;color:#eef4f6;" +
    "box-shadow:0 20px 56px rgba(0,0,0,0.72);position:relative;";
  backdrop.appendChild(card);

  const close = () => backdrop.remove();
  backdrop.addEventListener("pointerdown", (e) => { if (e.target === backdrop) close(); });

  const render = () => {
    if (!gate.isUnlocked()) {
      const buf = gate.getBuffer();
      const dots = [0, 1, 2, 3].map((i) =>
        `<span style="width:14px;height:14px;border-radius:50%;border:2px solid #7ef0d2;background:${i < buf.length ? "#7ef0d2" : "transparent"};display:inline-block;"></span>`
      ).join("");
      const keys = ["1","2","3","4","5","6","7","8","9","CLR","0","⌫"].map((k) =>
        `<button type="button" data-tpkey="${k}" style="padding:11px 0;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.07);color:#eef4f6;font:800 15px ui-monospace,monospace;cursor:pointer;touch-action:manipulation;">${k}</button>`
      ).join("");

      card.innerHTML = `
        <button id="tar-pin-close" type="button" aria-label="Close" style="position:absolute;top:10px;right:10px;width:30px;height:30px;border-radius:6px;border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.08);color:#fff;font:800 18px/1 system-ui;cursor:pointer;">×</button>
        <h3 style="margin:0 32px 6px 0;font:800 14px ui-monospace,monospace;color:#d5ae58;">DOWNLOAD TAR FILE</h3>
        <div style="font:400 12px system-ui;color:#a9bdc4;margin-bottom:12px;">Enter 4-digit access PIN to unlock the full FreeMilk TAR export.</div>
        <div id="tar-pin-dots" style="display:flex;gap:12px;justify-content:center;margin-bottom:10px;">${dots}</div>
        <input id="tar-pin-input" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" value="${buf}" placeholder="••••" aria-label="4-digit PIN" style="width:100%;box-sizing:border-box;text-align:center;letter-spacing:0.45em;padding:9px 12px;border-radius:6px;border:1px solid rgba(126,240,210,0.45);background:#061016;color:#eef4f6;font:800 16px ui-monospace,monospace;margin-bottom:10px;" />
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-bottom:10px;">${keys}</div>
        <button id="tar-pin-unlock" type="button" style="width:100%;padding:10px 12px;border:0;border-radius:7px;background:#d5ae58;color:#0c1216;font:900 13px ui-monospace,monospace;cursor:pointer;touch-action:manipulation;">UNLOCK</button>
        <div id="tar-pin-err" style="min-height:18px;margin-top:8px;font:700 12px ui-monospace,monospace;color:#ff6b77;text-align:center;"></div>
      `;

      card.querySelector<HTMLButtonElement>("#tar-pin-close")!.onclick = close;
      const inp = card.querySelector<HTMLInputElement>("#tar-pin-input")!;
      const errEl = card.querySelector<HTMLElement>("#tar-pin-err")!;
      const updateDots = () => {
        const cur = gate.getBuffer();
        card.querySelectorAll<HTMLElement>("#tar-pin-dots span").forEach((d, i) => {
          d.style.background = i < cur.length ? "#7ef0d2" : "transparent";
        });
      };
      const attempt = () => {
        if (gate.tryUnlock(inp.value)) {
          render();
        } else {
          gate.clear();
          inp.value = "";
          errEl.textContent = "Incorrect PIN. Try again.";
          card.classList.remove("cod-pin-shake");
          void card.offsetWidth;
          card.classList.add("cod-pin-shake");
          updateDots();
        }
      };
      inp.oninput = () => { gate.setInput(inp.value); inp.value = gate.getBuffer(); errEl.textContent = ""; updateDots(); };
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); attempt(); } };
      card.querySelectorAll<HTMLButtonElement>("button[data-tpkey]").forEach((kb) => {
        kb.onclick = () => {
          const k = kb.dataset.tpkey || "";
          if (k === "CLR") gate.clear();
          else if (k === "⌫") gate.backspace();
          else gate.appendDigit(k);
          inp.value = gate.getBuffer();
          errEl.textContent = "";
          updateDots();
        };
      });
      card.querySelector<HTMLButtonElement>("#tar-pin-unlock")!.onclick = attempt;
      try { inp.focus(); } catch {}
      return;
    }

    card.innerHTML = `
      <button id="tar-pin-close" type="button" aria-label="Close" style="position:absolute;top:10px;right:10px;width:30px;height:30px;border-radius:6px;border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.08);color:#fff;font:800 18px/1 system-ui;cursor:pointer;">×</button>
      <h3 style="margin:0 32px 8px 0;font:800 14px ui-monospace,monospace;color:#7ef0d2;">TAR EXPORT UNLOCKED</h3>
      <div style="font:400 12px/1.45 system-ui;color:#a9bdc4;margin-bottom:14px;">
        Pure-JS POSIX <b>ustar</b> archive ready with:<br/>
        <code>index.html</code>, <code>game.json</code> (v4.8.0), <code>manifest.webmanifest</code>, <code>sw.js</code>, <code>export.html</code>, <code>game.html</code>, <code>README.txt</code>.
      </div>
      <button id="tar-download-full" type="button" style="width:100%;padding:12px 14px;border:0;border-radius:8px;background:linear-gradient(90deg,#d5ae58,#f0d484);color:#0c1216;font:900 14px ui-monospace,monospace;letter-spacing:0.04em;cursor:pointer;touch-action:manipulation;">Download Full TAR</button>
      <div id="tar-dl-status" style="min-height:18px;margin-top:10px;font:700 12px ui-monospace,monospace;color:#7ef0d2;text-align:center;"></div>
    `;
    card.querySelector<HTMLButtonElement>("#tar-pin-close")!.onclick = close;
    const dlBtn = card.querySelector<HTMLButtonElement>("#tar-download-full")!;
    const stat = card.querySelector<HTMLElement>("#tar-dl-status")!;
    dlBtn.onclick = () => { stat.textContent = onDownloadTar(); };
  };

  render();
  document.body.appendChild(backdrop);
}
