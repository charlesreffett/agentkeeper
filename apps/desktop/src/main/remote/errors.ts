/** A refusal the client can act on. `status` follows HTTP semantics. */
export class RemoteError extends Error {
  override name = 'RemoteError'
  constructor(readonly status: 400 | 403 | 404 | 409 | 426 | 500, message: string) {
    super(message)
  }
}
