function hardenSession(session, appOrigin) {
  // Only the local app's main frame may enter HTML fullscreen.
  const allow = (contents, permission, url, details) =>
    permission === 'fullscreen' && details?.isMainFrame === true &&
    isFrameFromOrigin(contents?.mainFrame, appOrigin) &&
    isFrameFromOrigin({ url }, appOrigin);

  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(allow(contents, permission, details?.requestingUrl, details));
  });
  session.setPermissionCheckHandler((contents, permission, origin, details) =>
    allow(contents, permission, origin, details));
}

function isFrameFromOrigin(frame, origin) {
  try {
    return Boolean(origin && frame && new URL(frame.url).origin === origin);
  } catch {
    return false;
  }
}

module.exports = { hardenSession, isFrameFromOrigin };
