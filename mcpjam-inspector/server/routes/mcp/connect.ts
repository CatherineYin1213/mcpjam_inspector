import { Hono } from "hono";
import "../../types/hono"; // Type extensions
import {
  executeLocalServerConnect,
  parseLocalConnectRequestBody,
  respondWithLocalRouteError,
} from "../../utils/local-server-resolver.js";
import {
  executeDirectLocalHttpConnect,
  parseDirectLocalHttpConnectBody,
} from "../../utils/local-direct-http-connect.js";
import {
  executeDirectLocalStdioConnect,
  parseDirectLocalStdioConnectBody,
} from "../../utils/local-direct-stdio-connect.js";

const connect = new Hono();

connect.post("/", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch (error) {
    return c.json(
      {
        success: false,
        error: "Failed to parse request body",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      400,
    );
  }

  const directHttp = parseDirectLocalHttpConnectBody(body);
  if (directHttp) {
    return executeDirectLocalHttpConnect(c, directHttp, {
      removeOnFailure: true,
    });
  }

  const directStdio = parseDirectLocalStdioConnectBody(body);
  if (directStdio) {
    return executeDirectLocalStdioConnect(c, directStdio, {
      removeOnFailure: true,
    });
  }

  const parsed = parseLocalConnectRequestBody(c, body);
  if (!parsed.ok) {
    return respondWithLocalRouteError(c, parsed.error);
  }

  // First-time connects: clean up the manager entry on failure so a doomed
  // entry doesn't shadow subsequent connects under the same display name.
  return executeLocalServerConnect(c, parsed.params, { removeOnFailure: true });
});

export default connect;
