/** An error the API answers with this status and message. */
export function httpError(statusCode, message, code) {
  return Object.assign(new Error(message), { statusCode, ...(code && { code }) });
}
