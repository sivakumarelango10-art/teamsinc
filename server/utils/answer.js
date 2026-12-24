/** A route that answers { success, [key]: result }. A result without a key is spread into the answer. */
export const answer = (key, run, status = 200) => async (req, res) => {
  const result = await run(req);
  res.status(status).json({ success: true, ...(key ? { [key]: result } : result) });
};

/** Routes read req.body without checking whether the request had one. */
export const withBody = (req, _res, next) => {
  req.body ??= {};
  next();
};
