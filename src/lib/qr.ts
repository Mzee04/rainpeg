import QRCode from "qrcode";

export async function invoiceQr(text: string): Promise<string> {
  return QRCode.toString(text, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#07141c", light: "#ffffff" },
  });
}
