const SECRET = /(^|\/)(\.env(\.[^/]+)?|[^/]*\.(pem|key|p12|pfx|jks|keystore|kdbx|tfvars)|id_(rsa|dsa|ecdsa|ed25519)|\.(npmrc|netrc|pypirc|htpasswd)|[^/]*(secret|credential)[^/]*)$/i
const TEMPLATE = /\.(example|sample|template|dist)$/i

/** A guess from the name alone, for choosing defaults; it protects nothing by itself. */
export function looksSecret(path: string): boolean {
  return SECRET.test(path) && !TEMPLATE.test(path)
}
