/** Frames the GPU may hold: one being drawn, one waiting behind it. */
const heldFrames = 2;

/** What the backlog reads of a `GPUDevice`. */
type FrameDevice = {
  queue: { onSubmittedWorkDone(): PromiseLike<unknown> };
};

/**
 * Frames submitted to the GPU and not drawn yet. A submission returns at once,
 * so a burst of changes (a slider dragged, a key repeated) on a slow GPU would
 * queue one full frame per change and freeze the display until the last one.
 */
export class GpuFrameBacklog {
  private unfinished = 0;

  /** True while the GPU holds all the frames it may: keep the next one for later. */
  get isFull() {
    return this.unfinished >= heldFrames;
  }

  /** Call right after a frame was submitted to `device`. */
  frameSubmitted(device: FrameDevice) {
    this.unfinished += 1;
    const finished = () => {
      this.unfinished -= 1;
    };
    // A lost device settles this promise too: the count always comes back down.
    device.queue.onSubmittedWorkDone().then(finished, finished);
  }
}
