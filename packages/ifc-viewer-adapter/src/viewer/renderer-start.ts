import type { Renderer } from "@ifc-lite/renderer";

/**
 * The renderer gives the browser ten seconds to hand over a GPU adapter. A
 * software or remote GPU can take longer while the page left behind by a
 * reload still releases its scene, so the request is made again.
 */
const adapterRequests = 6;
const adapterTimeoutMessage = "GPU adapter request timed out";

/** Start the renderer, asking again for an adapter the browser was slow to give. */
export async function startRenderer(
  renderer: Pick<Renderer, "init">,
  isDisposed: () => boolean,
) {
  for (let request = 1; ; request++) {
    try {
      await renderer.init();
      return;
    } catch (error) {
      const timedOut =
        error instanceof Error && error.message === adapterTimeoutMessage;
      if (!timedOut || request >= adapterRequests || isDisposed()) throw error;
    }
  }
}
