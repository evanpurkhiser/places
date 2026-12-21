// Each renderer owns one reusable bitmap. Allocate it on the first draw.
export function createPinCanvas() {
  let context: OffscreenCanvasRenderingContext2D | null = null;

  return (size: number) => {
    if (!context || context.canvas.width !== size) {
      context = new OffscreenCanvas(size, size).getContext('2d', {
        willReadFrequently: true,
      });
    } else {
      context.reset();
    }

    return context;
  };
}
