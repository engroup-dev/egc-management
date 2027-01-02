import { movementPrintHtml } from "../../../hooks/finance/moneyReviewHelpers";
import { MONEY_STATUS, type MoneyMovement } from "../../../hooks/finance/useMoney";

/** Prints one entry through a hidden frame, as printPurchase does. */
export function printMovement(m: MoneyMovement, urls: string[]) {
  const frame = document.createElement("iframe");
  frame.style.cssText =
    "position:fixed;width:0;height:0;border:0;right:0;bottom:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(movementPrintHtml(m, urls, MONEY_STATUS[m.status].label));
  doc.close();
  // Print once every image has loaded (or failed), so none prints blank.
  Promise.all(
    Array.from(doc.images).map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.onload = () => res();
            img.onerror = () => res();
          }),
    ),
  ).then(() => {
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 1000);
  });
}
