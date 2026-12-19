// Port of Source/Buffer.h (PixelToaster::Buffer<integer32>)

export class PixelBuffer {
  constructor(width, height, clearColor = 0x000000) {
    this._width = width;
    this._height = height;
    this._clearColor = this._toAbgr(clearColor);
    this.imageData = new ImageData(width, height);
    this.data32 = new Uint32Array(this.imageData.data.buffer);
    this.clear();
  }

  width() {
    return this._width;
  }

  height() {
    return this._height;
  }

  /**
   * Convert 0xRRGGBB integer32 color into little-endian 0xAABBGGRR for ImageData Uint32Array.
   */
  _toAbgr(rgb) {
    const r = (rgb >> 16) & 0xff;
    const g = (rgb >> 8) & 0xff;
    const b = rgb & 0xff;
    return ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  setPixel(x, y, rgb) {
    if (x >= 0 && y >= 0 && x < this._width && y < this._height) {
      this.data32[y * this._width + x] = this._toAbgr(rgb);
    }
  }

  clear() {
    this.data32.fill(this._clearColor);
  }

  clearTransparent() {
    this.data32.fill(0);
  }

  output(ctx) {
    ctx.putImageData(this.imageData, 0, 0);
  }

  outputOverlay(ctx, overlayCanvas, overlayCtx) {
    overlayCtx.putImageData(this.imageData, 0, 0);
    ctx.drawImage(overlayCanvas, 0, 0);
  }
}
