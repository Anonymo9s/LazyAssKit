"use strict"

/** Stub for next/server — cutover must never build HTTP responses. */
function boom() {
  throw new Error(
    "wallet-cutover: next/server is stubbed and must not be used in this bundle",
  )
}

module.exports = new Proxy(
  {},
  {
    get(_t, prop) {
      if (prop === "__esModule") return true
      if (prop === "default") return module.exports
      return boom
    },
  },
)
