/**
 * One input action at a time.
 *
 * Tool calls run concurrently: an agent can send several in parallel, and over
 * HTTP every client gets its own server. A call that waits in the middle of its
 * input (da_key holding a key for `holdMs`, da_click_text while OCR runs between
 * finding the text and clicking it) lets another call's input land inside it: a
 * click while shift is held, typing while a drag holds the mouse button.
 *
 * `withInputLock` queues each action behind the ones already queued, so the
 * next starts only when the previous has finished.
 */
let tail: Promise<unknown> = Promise.resolve()

export function withInputLock<T>(action: () => Promise<T>): Promise<T> {
  const run = tail.then(action)
  tail = run
  return run
}
