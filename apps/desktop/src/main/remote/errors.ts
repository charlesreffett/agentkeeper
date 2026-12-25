/** A refusal the client can act on. `status` follows HTTP semantics. */
export class RemoteError extends Error {
  override name = 'RemoteError'
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 426 | 429 | 500 | 503, message: string) {
    super(message)
  }
}
