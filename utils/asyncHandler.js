// Wrap async route handlers so rejected promises reach the Express error handler
// instead of crashing the process (unhandled rejection).
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
