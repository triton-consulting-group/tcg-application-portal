// Only authentication failures before a route runs may invite a client to replay a write.
const markExpiredToken = (res, error) => {
  if (error.code === 'auth/id-token-expired') {
    res?.setHeader('WWW-Authenticate', 'Bearer error="invalid_token", error_description="expired"');
  }
};

module.exports = { markExpiredToken };
