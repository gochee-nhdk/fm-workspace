const { handleApiRequest } = require('../../server/src/app');

module.exports = async function handler(req, res) {
  const rawAction = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action;
  const action = String(rawAction || '').replace(/[^a-z0-9-]/gi, '');
  const forcedPath = action ? `/notifications/${action}` : '/notifications';
  return handleApiRequest(req, res, forcedPath);
};
