declare module "qrcode/lib/core/qrcode.js" {
  interface BitMatrix {
    size: number;
    get(row: number, col: number): number;
  }
  const QRCode: {
    create(
      data: string,
      options?: { errorCorrectionLevel?: "L" | "M" | "Q" | "H" },
    ): { modules: BitMatrix };
  };
  export default QRCode;
}
