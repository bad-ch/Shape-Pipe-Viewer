export const CSS = `
.spv-viewport{position:relative;overflow:hidden;width:100%;height:100%;touch-action:none;-webkit-tap-highlight-color:rgba(0,0,0,0);user-select:none}
.spv-viewport canvas.spv-canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;outline:none}
.spv-overlaycontainer,.spv-overlaycontainer-stopevent{position:absolute;z-index:0;width:100%;height:100%;pointer-events:none}
.spv-overlaycontainer>*,.spv-overlaycontainer-stopevent>*{pointer-events:auto}
.spv-unselectable{user-select:none}
.spv-control{position:absolute;background:rgba(255,255,255,.4);border-radius:4px;padding:2px;font:12px/1.2 sans-serif}
.spv-control:hover{background:rgba(255,255,255,.6)}
.spv-control button{display:block;margin:1px;padding:0;color:#fff;font-weight:700;text-decoration:none;font-size:inherit;text-align:center;height:1.375em;width:1.375em;line-height:.4em;background:rgba(0,60,136,.5);border:none;border-radius:2px;cursor:pointer}
.spv-control button:hover,.spv-control button:focus{background:rgba(0,60,136,.7)}
.spv-zoom{top:.5em;left:.5em}
.spv-rotate{top:.5em;right:.5em}
.spv-rotate button{width:auto;min-width:1.375em;padding:0 .3em;line-height:1.2em}
.spv-attribution{right:.5em;bottom:.5em;max-width:calc(100% - 1.3em);background:rgba(255,255,255,.7);padding:2px 6px;color:#333}
.spv-attribution ul{margin:0;padding:0 .5em;list-style:none;font-size:10px}
.spv-attribution li{display:inline;list-style:none}
.spv-attribution li:not(:last-child):after{content:" "}
.spv-legend{right:.5em;bottom:2.8em;display:flex;flex-direction:column;max-width:min(18em,calc(100% - 1em));max-height:45%;background:rgba(255,255,255,.92);color:#222;box-shadow:0 2px 8px rgba(0,0,0,.2)}
.spv-legend:hover{background:rgba(255,255,255,.95)}
.spv-legend.spv-control button{width:auto;height:auto;align-self:flex-end;padding:3px 8px;line-height:1.2}
.spv-legend-body{overflow:auto;min-height:0;padding:0 6px 2px;user-select:text}
.spv-legend-body[hidden]{display:none}
.spv-legend-body h4{margin:6px 0 3px;font-size:12px}
.spv-legend-body h5{margin:5px 0 2px;font-size:11px;font-weight:600;color:#555}
.spv-legend-body ul{margin:0;padding:0;list-style:none}
.spv-legend-body li{display:flex;align-items:center;gap:6px;margin:1px 0}
.spv-legend-body img{flex:none;min-width:20px;object-fit:contain}
.spv-legend-status{margin:3px 0;color:#777}
.spv-scale-line{left:8px;bottom:8px;background:rgba(0,60,136,.3);padding:2px}
.spv-scale-line-inner{border:1px solid #eee;border-top:none;color:#eee;font-size:10px;text-align:center;margin:1px;will-change:contents,width;transition:all .25s}
.spv-mouse-position{top:.5em;right:4em;background:rgba(255,255,255,.7);padding:2px 6px;color:#222;font-family:monospace}
.spv-dragbox{position:absolute;z-index:1;border:2px solid #07f;background:rgba(0,119,255,.15);pointer-events:none;box-sizing:border-box}
.spv-full-screen{right:.5em;top:2.5em}
.spv-overlaycontainer-stopevent>.spv-height{position:absolute;display:flex;align-items:center;gap:5px;padding:3px 6px;background:rgba(255,255,255,.95);color:#222;border-radius:6px;box-shadow:0 1px 6px rgba(0,0,0,.35);font:12px/1.2 sans-serif;white-space:nowrap}
.spv-overlaycontainer-stopevent>.spv-height[hidden]{display:none}
.spv-height button{width:24px;height:24px;padding:0;border:none;border-radius:4px;background:#0099ff;color:#fff;font:700 15px/1 sans-serif;cursor:ns-resize;touch-action:none}
.spv-height input{width:5.5em;font:inherit;margin:0}
.spv-height small{color:#666}
.spv-overlaycontainer-stopevent>.spv-cutbox{position:absolute;inset:0;pointer-events:none}
.spv-cutbox>.spv-control{pointer-events:auto}
.spv-cutbox-toggle{top:.5em;left:2.8em}
.spv-cutbox-toggle button svg{display:block;margin:auto}
.spv-cutbox-toggle button[aria-pressed=true],.spv-cutbox-toggle button[aria-pressed=true]:hover{background:#e57300}
.spv-cutbox .spv-cutbox-panel{left:50%;bottom:2.6em;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:4px 10px;width:max-content;max-width:calc(100% - 2em);padding:5px 10px;background:rgba(255,255,255,.9);color:#222;box-shadow:0 2px 8px rgba(0,0,0,.2)}
.spv-cutbox .spv-cutbox-panel[hidden]{display:none}
.spv-cutbox-panel label{display:flex;align-items:center;gap:4px}
.spv-cutbox-panel input{font:inherit;margin:0}
.spv-cutbox-panel input[type=number]{width:5em}
.spv-cutbox-panel input[type=range]{width:90px}
.spv-cutbox-panel output{width:2.8em}
.spv-cutbox-panel .spv-control button,.spv-cutbox-panel button{width:auto;height:auto;padding:3px 8px;line-height:1.2}
.spv-cutbox-x span{color:#c62828;font-weight:700}
.spv-cutbox-y span{color:#2e7d32;font-weight:700}
.spv-cutbox-z span{color:#1565c0;font-weight:700}
.spv-overlaycontainer-stopevent>.spv-los{position:absolute;inset:0;pointer-events:none}
.spv-los>.spv-control{pointer-events:auto}
.spv-los-toggle{top:.5em;left:5.1em}
.spv-los-toggle button svg{display:block;margin:auto}
.spv-los-toggle button[aria-pressed=true],.spv-los-toggle button[aria-pressed=true]:hover{background:#00875a}
.spv-los .spv-los-panel{left:50%;top:2.6em;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:4px 10px;width:max-content;max-width:min(calc(100% - 2em),42em);padding:5px 10px;background:rgba(255,255,255,.9);color:#222;box-shadow:0 2px 8px rgba(0,0,0,.2)}
.spv-los .spv-los-panel[hidden]{display:none}
.spv-los-panel label{display:flex;align-items:center;gap:4px}
.spv-los-panel input{font:inherit;margin:0}
.spv-los-panel input[type=number]{width:5em}
.spv-los-panel input[type=range]{width:70px}
.spv-los-panel input[type=color]{width:2.2em;height:1.7em;padding:0;border:none;background:none;cursor:pointer}
.spv-los-panel.spv-control button{width:auto;height:auto;padding:3px 8px;line-height:1.2}
.spv-overlaycontainer>.spv-los-marker{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.spv-overlaycontainer>.spv-los-marker[hidden]{display:none}
.spv-los-marker>*{position:absolute;box-sizing:border-box;margin:0;transform:translate(-50%,-50%)}
.spv-los-marker>.spv-los-stem{height:2px;margin-top:-1px;transform-origin:0 50%;background:#fff;box-shadow:0 0 2px #000}
.spv-los-marker>.spv-los-foot,.spv-los-marker>.spv-los-eye,.spv-los-marker>.spv-los-lift{display:flex;align-items:center;justify-content:center;padding:0;border:2px solid #fff;background:#00875a;color:#fff;box-shadow:0 1px 5px rgba(0,0,0,.55);pointer-events:auto;cursor:grab;touch-action:none}
.spv-los-marker>.spv-los-foot{width:12px;height:12px;border-radius:50%}
.spv-los-marker>.spv-los-eye{width:36px;height:36px;border-radius:50%}
.spv-los-marker>.spv-los-lift{width:20px;height:28px;border-radius:10px;cursor:ns-resize}
.spv-los-marker>.spv-los-foot:active,.spv-los-marker>.spv-los-eye:active{cursor:grabbing}
.spv-los-marker>.spv-los-label{transform:translate(0,-50%);white-space:nowrap;padding:3px 6px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:600 11px/1.2 sans-serif}
`;

let injected = false;
export function injectStyles(): void {
  if (injected || typeof document === 'undefined') {
    return;
  }
  injected = true;
  const style = document.createElement('style');
  style.setAttribute('data-spv', '');
  style.textContent = CSS;
  document.head.prepend(style);
}
