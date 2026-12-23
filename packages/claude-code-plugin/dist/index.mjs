var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// ../agent-control/dist/index.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { PartySocket } from "partysocket";
import WebSocket from "ws";

// ../../node_modules/openapi-fetch/dist/index.mjs
var PATH_PARAM_RE = /\{[^{}]+\}/g;
var supportsRequestInitExt = () => {
  return typeof process === "object" && Number.parseInt(process?.versions?.node?.substring(0, 2)) >= 18 && process.versions.undici;
};
function randomID() {
  return Math.random().toString(36).slice(2, 11);
}
function createClient(clientOptions) {
  let {
    baseUrl = "",
    Request: CustomRequest = globalThis.Request,
    fetch: baseFetch = globalThis.fetch,
    querySerializer: globalQuerySerializer,
    bodySerializer: globalBodySerializer,
    pathSerializer: globalPathSerializer,
    headers: baseHeaders,
    requestInitExt = void 0,
    ...baseOptions
  } = { ...clientOptions };
  requestInitExt = supportsRequestInitExt() ? requestInitExt : void 0;
  baseUrl = removeTrailingSlash(baseUrl);
  const globalMiddlewares = [];
  async function coreFetch(schemaPath, fetchOptions) {
    const {
      baseUrl: localBaseUrl,
      fetch: fetch2 = baseFetch,
      Request: Request2 = CustomRequest,
      headers,
      params = {},
      parseAs = "json",
      querySerializer: requestQuerySerializer,
      bodySerializer = globalBodySerializer ?? defaultBodySerializer,
      pathSerializer: requestPathSerializer,
      body,
      middleware: requestMiddlewares = [],
      ...init
    } = fetchOptions || {};
    let finalBaseUrl = baseUrl;
    if (localBaseUrl) {
      finalBaseUrl = removeTrailingSlash(localBaseUrl) ?? baseUrl;
    }
    let querySerializer = typeof globalQuerySerializer === "function" ? globalQuerySerializer : createQuerySerializer(globalQuerySerializer);
    if (requestQuerySerializer) {
      querySerializer = typeof requestQuerySerializer === "function" ? requestQuerySerializer : createQuerySerializer({
        ...typeof globalQuerySerializer === "object" ? globalQuerySerializer : {},
        ...requestQuerySerializer
      });
    }
    const pathSerializer = requestPathSerializer || globalPathSerializer || defaultPathSerializer;
    const serializedBody = body === void 0 ? void 0 : bodySerializer(
      body,
      // Note: we declare mergeHeaders() both here and below because it’s a bit of a chicken-or-egg situation:
      // bodySerializer() needs all headers so we aren’t dropping ones set by the user, however,
      // the result of this ALSO sets the lowest-priority content-type header. So we re-merge below,
      // setting the content-type at the very beginning to be overwritten.
      // Lastly, based on the way headers work, it’s not a simple “present-or-not” check becauase null intentionally un-sets headers.
      mergeHeaders(baseHeaders, headers, params.header)
    );
    const finalHeaders = mergeHeaders(
      // with no body, we should not to set Content-Type
      serializedBody === void 0 || // if serialized body is FormData; browser will correctly set Content-Type & boundary expression
      serializedBody instanceof FormData ? {} : {
        "Content-Type": "application/json"
      },
      baseHeaders,
      headers,
      params.header
    );
    const finalMiddlewares = [...globalMiddlewares, ...requestMiddlewares];
    const requestInit = {
      redirect: "follow",
      ...baseOptions,
      ...init,
      body: serializedBody,
      headers: finalHeaders
    };
    let id;
    let options;
    let request = new Request2(
      createFinalURL(schemaPath, { baseUrl: finalBaseUrl, params, querySerializer, pathSerializer }),
      requestInit
    );
    let response;
    for (const key in init) {
      if (!(key in request)) {
        request[key] = init[key];
      }
    }
    if (finalMiddlewares.length) {
      id = randomID();
      options = Object.freeze({
        baseUrl: finalBaseUrl,
        fetch: fetch2,
        parseAs,
        querySerializer,
        bodySerializer,
        pathSerializer
      });
      for (const m of finalMiddlewares) {
        if (m && typeof m === "object" && typeof m.onRequest === "function") {
          const result = await m.onRequest({
            request,
            schemaPath,
            params,
            options,
            id
          });
          if (result) {
            if (result instanceof Request2) {
              request = result;
            } else if (result instanceof Response) {
              response = result;
              break;
            } else {
              throw new Error("onRequest: must return new Request() or Response() when modifying the request");
            }
          }
        }
      }
    }
    if (!response) {
      try {
        response = await fetch2(request, requestInitExt);
      } catch (error2) {
        let errorAfterMiddleware = error2;
        if (finalMiddlewares.length) {
          for (let i = finalMiddlewares.length - 1; i >= 0; i--) {
            const m = finalMiddlewares[i];
            if (m && typeof m === "object" && typeof m.onError === "function") {
              const result = await m.onError({
                request,
                error: errorAfterMiddleware,
                schemaPath,
                params,
                options,
                id
              });
              if (result) {
                if (result instanceof Response) {
                  errorAfterMiddleware = void 0;
                  response = result;
                  break;
                }
                if (result instanceof Error) {
                  errorAfterMiddleware = result;
                  continue;
                }
                throw new Error("onError: must return new Response() or instance of Error");
              }
            }
          }
        }
        if (errorAfterMiddleware) {
          throw errorAfterMiddleware;
        }
      }
      if (finalMiddlewares.length) {
        for (let i = finalMiddlewares.length - 1; i >= 0; i--) {
          const m = finalMiddlewares[i];
          if (m && typeof m === "object" && typeof m.onResponse === "function") {
            const result = await m.onResponse({
              request,
              response,
              schemaPath,
              params,
              options,
              id
            });
            if (result) {
              if (!(result instanceof Response)) {
                throw new Error("onResponse: must return new Response() when modifying the response");
              }
              response = result;
            }
          }
        }
      }
    }
    const contentLength = response.headers.get("Content-Length");
    if (response.status === 204 || request.method === "HEAD" || contentLength === "0" && !response.headers.get("Transfer-Encoding")?.includes("chunked")) {
      return response.ok ? { data: void 0, response } : { error: void 0, response };
    }
    if (response.ok) {
      const getResponseData = async () => {
        if (parseAs === "stream") {
          return response.body;
        }
        if (parseAs === "json" && !contentLength) {
          const raw = await response.text();
          return raw ? JSON.parse(raw) : void 0;
        }
        return await response[parseAs]();
      };
      return { data: await getResponseData(), response };
    }
    let error = await response.text();
    try {
      error = JSON.parse(error);
    } catch {
    }
    return { error, response };
  }
  return {
    request(method, url, init) {
      return coreFetch(url, { ...init, method: method.toUpperCase() });
    },
    /** Call a GET endpoint */
    GET(url, init) {
      return coreFetch(url, { ...init, method: "GET" });
    },
    /** Call a PUT endpoint */
    PUT(url, init) {
      return coreFetch(url, { ...init, method: "PUT" });
    },
    /** Call a POST endpoint */
    POST(url, init) {
      return coreFetch(url, { ...init, method: "POST" });
    },
    /** Call a DELETE endpoint */
    DELETE(url, init) {
      return coreFetch(url, { ...init, method: "DELETE" });
    },
    /** Call a OPTIONS endpoint */
    OPTIONS(url, init) {
      return coreFetch(url, { ...init, method: "OPTIONS" });
    },
    /** Call a HEAD endpoint */
    HEAD(url, init) {
      return coreFetch(url, { ...init, method: "HEAD" });
    },
    /** Call a PATCH endpoint */
    PATCH(url, init) {
      return coreFetch(url, { ...init, method: "PATCH" });
    },
    /** Call a TRACE endpoint */
    TRACE(url, init) {
      return coreFetch(url, { ...init, method: "TRACE" });
    },
    /** Register middleware */
    use(...middleware) {
      for (const m of middleware) {
        if (!m) {
          continue;
        }
        if (typeof m !== "object" || !("onRequest" in m || "onResponse" in m || "onError" in m)) {
          throw new Error("Middleware must be an object with one of `onRequest()`, `onResponse() or `onError()`");
        }
        globalMiddlewares.push(m);
      }
    },
    /** Unregister middleware */
    eject(...middleware) {
      for (const m of middleware) {
        const i = globalMiddlewares.indexOf(m);
        if (i !== -1) {
          globalMiddlewares.splice(i, 1);
        }
      }
    }
  };
}
function serializePrimitiveParam(name, value, options) {
  if (value === void 0 || value === null) {
    return "";
  }
  if (typeof value === "object") {
    throw new Error(
      "Deeply-nested arrays/objects aren\u2019t supported. Provide your own `querySerializer()` to handle these."
    );
  }
  return `${name}=${options?.allowReserved === true ? value : encodeURIComponent(value)}`;
}
function serializeObjectParam(name, value, options) {
  if (!value || typeof value !== "object") {
    return "";
  }
  const values = [];
  const joiner = {
    simple: ",",
    label: ".",
    matrix: ";"
  }[options.style] || "&";
  if (options.style !== "deepObject" && options.explode === false) {
    for (const k in value) {
      values.push(k, options.allowReserved === true ? value[k] : encodeURIComponent(value[k]));
    }
    const final2 = values.join(",");
    switch (options.style) {
      case "form": {
        return `${name}=${final2}`;
      }
      case "label": {
        return `.${final2}`;
      }
      case "matrix": {
        return `;${name}=${final2}`;
      }
      default: {
        return final2;
      }
    }
  }
  for (const k in value) {
    const finalName = options.style === "deepObject" ? `${name}[${k}]` : k;
    values.push(serializePrimitiveParam(finalName, value[k], options));
  }
  const final = values.join(joiner);
  return options.style === "label" || options.style === "matrix" ? `${joiner}${final}` : final;
}
function serializeArrayParam(name, value, options) {
  if (!Array.isArray(value)) {
    return "";
  }
  if (options.explode === false) {
    const joiner2 = { form: ",", spaceDelimited: "%20", pipeDelimited: "|" }[options.style] || ",";
    const final = (options.allowReserved === true ? value : value.map((v) => encodeURIComponent(v))).join(joiner2);
    switch (options.style) {
      case "simple": {
        return final;
      }
      case "label": {
        return `.${final}`;
      }
      case "matrix": {
        return `;${name}=${final}`;
      }
      // case "spaceDelimited":
      // case "pipeDelimited":
      default: {
        return `${name}=${final}`;
      }
    }
  }
  const joiner = { simple: ",", label: ".", matrix: ";" }[options.style] || "&";
  const values = [];
  for (const v of value) {
    if (options.style === "simple" || options.style === "label") {
      values.push(options.allowReserved === true ? v : encodeURIComponent(v));
    } else {
      values.push(serializePrimitiveParam(name, v, options));
    }
  }
  return options.style === "label" || options.style === "matrix" ? `${joiner}${values.join(joiner)}` : values.join(joiner);
}
function createQuerySerializer(options) {
  return function querySerializer(queryParams) {
    const search = [];
    if (queryParams && typeof queryParams === "object") {
      for (const name in queryParams) {
        const value = queryParams[name];
        if (value === void 0 || value === null) {
          continue;
        }
        if (Array.isArray(value)) {
          if (value.length === 0) {
            continue;
          }
          search.push(
            serializeArrayParam(name, value, {
              style: "form",
              explode: true,
              ...options?.array,
              allowReserved: options?.allowReserved || false
            })
          );
          continue;
        }
        if (typeof value === "object") {
          search.push(
            serializeObjectParam(name, value, {
              style: "deepObject",
              explode: true,
              ...options?.object,
              allowReserved: options?.allowReserved || false
            })
          );
          continue;
        }
        search.push(serializePrimitiveParam(name, value, options));
      }
    }
    return search.join("&");
  };
}
function defaultPathSerializer(pathname, pathParams) {
  let nextURL = pathname;
  for (const match of pathname.match(PATH_PARAM_RE) ?? []) {
    let name = match.substring(1, match.length - 1);
    let explode = false;
    let style = "simple";
    if (name.endsWith("*")) {
      explode = true;
      name = name.substring(0, name.length - 1);
    }
    if (name.startsWith(".")) {
      style = "label";
      name = name.substring(1);
    } else if (name.startsWith(";")) {
      style = "matrix";
      name = name.substring(1);
    }
    if (!pathParams || pathParams[name] === void 0 || pathParams[name] === null) {
      continue;
    }
    const value = pathParams[name];
    if (Array.isArray(value)) {
      nextURL = nextURL.replace(match, serializeArrayParam(name, value, { style, explode }));
      continue;
    }
    if (typeof value === "object") {
      nextURL = nextURL.replace(match, serializeObjectParam(name, value, { style, explode }));
      continue;
    }
    if (style === "matrix") {
      nextURL = nextURL.replace(match, `;${serializePrimitiveParam(name, value)}`);
      continue;
    }
    nextURL = nextURL.replace(match, style === "label" ? `.${encodeURIComponent(value)}` : encodeURIComponent(value));
  }
  return nextURL;
}
function defaultBodySerializer(body, headers) {
  if (body instanceof FormData) {
    return body;
  }
  if (headers) {
    const contentType = headers.get instanceof Function ? headers.get("Content-Type") ?? headers.get("content-type") : headers["Content-Type"] ?? headers["content-type"];
    if (contentType === "application/x-www-form-urlencoded") {
      return new URLSearchParams(body).toString();
    }
  }
  return JSON.stringify(body);
}
function createFinalURL(pathname, options) {
  let finalURL = `${options.baseUrl}${pathname}`;
  if (options.params?.path) {
    finalURL = options.pathSerializer(finalURL, options.params.path);
  }
  let search = options.querySerializer(options.params.query ?? {});
  if (search.startsWith("?")) {
    search = search.substring(1);
  }
  if (search) {
    finalURL += `?${search}`;
  }
  return finalURL;
}
function mergeHeaders(...allHeaders) {
  const finalHeaders = new Headers();
  for (const h of allHeaders) {
    if (!h || typeof h !== "object") {
      continue;
    }
    const iterator = h instanceof Headers ? h.entries() : Object.entries(h);
    for (const [k, v] of iterator) {
      if (v === null) {
        finalHeaders.delete(k);
      } else if (Array.isArray(v)) {
        for (const v2 of v) {
          finalHeaders.append(k, v2);
        }
      } else if (v !== void 0) {
        finalHeaders.set(k, v);
      }
    }
  }
  return finalHeaders;
}
function removeTrailingSlash(url) {
  if (url.endsWith("/")) {
    return url.substring(0, url.length - 1);
  }
  return url;
}

// ../agent-control/dist/index.mjs
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var A2A_TASK_STATES = [
  "SUBMITTED",
  "WORKING",
  "INPUT_REQUIRED",
  "COMPLETED",
  "CANCELED",
  "FAILED",
  "REJECTED",
  "AUTH_REQUIRED"
];
var A2A_ROLES = ["USER", "AGENT"];
var TASK_STATE_SET = new Set(A2A_TASK_STATES);
var ROLE_SET = new Set(A2A_ROLES);
var PART_CONTENT_KEYS = ["text", "raw", "url", "data"];
var PART_KEYS = /* @__PURE__ */ new Set([
  ...PART_CONTENT_KEYS,
  "metadata",
  "filename",
  "mediaType"
]);
var MESSAGE_KEYS = /* @__PURE__ */ new Set([
  "messageId",
  "role",
  "parts",
  "contextId",
  "taskId",
  "metadata",
  "extensions",
  "referenceTaskIds"
]);
var ARTIFACT_KEYS = /* @__PURE__ */ new Set([
  "artifactId",
  "parts",
  "name",
  "description",
  "metadata",
  "extensions"
]);
var STATUS_KEYS = /* @__PURE__ */ new Set(["state", "message", "timestamp"]);
var TASK_KEYS = /* @__PURE__ */ new Set([
  "id",
  "status",
  "contextId",
  "artifacts",
  "history",
  "metadata"
]);
function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function rejectUnknownKeys(obj, allowed, path, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`${path}: unknown field '${key}' is not permitted`);
    }
  }
}
function checkOptionalString(obj, key, path, errors) {
  if (key in obj && typeof obj[key] !== "string") {
    errors.push(`${path}.${key}: expected string`);
  }
}
function checkOptionalStringArray(obj, key, path, errors) {
  if (!(key in obj)) return;
  const arr = obj[key];
  if (!Array.isArray(arr)) {
    errors.push(`${path}.${key}: expected array of string`);
    return;
  }
  arr.forEach((el, i) => {
    if (typeof el !== "string") {
      errors.push(`${path}.${key}[${i}]: expected string`);
    }
  });
}
function checkOptionalObject(obj, key, path, errors) {
  if (key in obj && !isPlainObject(obj[key])) {
    errors.push(`${path}.${key}: expected object`);
  }
}
function validatePart(input, path, errors) {
  if (!isPlainObject(input)) {
    errors.push(`${path}: expected object`);
    return;
  }
  rejectUnknownKeys(input, PART_KEYS, path, errors);
  const contentPresent = PART_CONTENT_KEYS.filter((k) => k in input);
  if (contentPresent.length !== 1) {
    errors.push(
      `${path}: exactly one content field (text|raw|url|data) required, found ${contentPresent.length}`
    );
  }
  if ("text" in input && typeof input.text !== "string") {
    errors.push(`${path}.text: expected string`);
  }
  if ("raw" in input && typeof input.raw !== "string") {
    errors.push(`${path}.raw: expected string`);
  }
  if ("url" in input && typeof input.url !== "string") {
    errors.push(`${path}.url: expected string`);
  }
  checkOptionalObject(input, "metadata", path, errors);
  checkOptionalString(input, "filename", path, errors);
  checkOptionalString(input, "mediaType", path, errors);
}
function validateParts(input, path, errors) {
  if (!Array.isArray(input)) {
    errors.push(`${path}: expected array of parts`);
    return;
  }
  if (input.length < 1) {
    errors.push(`${path}: at least one part required`);
  }
  input.forEach((p, i) => validatePart(p, `${path}[${i}]`, errors));
}
function validateMessageInto(input, path, errors) {
  if (!isPlainObject(input)) {
    errors.push(`${path}: expected object`);
    return;
  }
  rejectUnknownKeys(input, MESSAGE_KEYS, path, errors);
  if (typeof input.messageId !== "string" || input.messageId.length === 0) {
    errors.push(`${path}.messageId: required non-empty string`);
  }
  if (typeof input.role !== "string" || !ROLE_SET.has(input.role)) {
    errors.push(
      `${path}.role: required, must be one of ${A2A_ROLES.join(" | ")}`
    );
  }
  if (!("parts" in input)) {
    errors.push(`${path}.parts: required`);
  } else {
    validateParts(input.parts, `${path}.parts`, errors);
  }
  checkOptionalString(input, "contextId", path, errors);
  checkOptionalString(input, "taskId", path, errors);
  checkOptionalObject(input, "metadata", path, errors);
  checkOptionalStringArray(input, "extensions", path, errors);
  checkOptionalStringArray(input, "referenceTaskIds", path, errors);
}
function validateArtifactInto(input, path, errors) {
  if (!isPlainObject(input)) {
    errors.push(`${path}: expected object`);
    return;
  }
  rejectUnknownKeys(input, ARTIFACT_KEYS, path, errors);
  if (typeof input.artifactId !== "string" || input.artifactId.length === 0) {
    errors.push(`${path}.artifactId: required non-empty string`);
  }
  if (!("parts" in input)) {
    errors.push(`${path}.parts: required`);
  } else {
    validateParts(input.parts, `${path}.parts`, errors);
  }
  checkOptionalString(input, "name", path, errors);
  checkOptionalString(input, "description", path, errors);
  checkOptionalObject(input, "metadata", path, errors);
  checkOptionalStringArray(input, "extensions", path, errors);
}
function validateStatusInto(input, path, errors) {
  if (!isPlainObject(input)) {
    errors.push(`${path}: expected object`);
    return;
  }
  rejectUnknownKeys(input, STATUS_KEYS, path, errors);
  if (typeof input.state !== "string" || !TASK_STATE_SET.has(input.state)) {
    errors.push(
      `${path}.state: required, must be one of ${A2A_TASK_STATES.join(" | ")}`
    );
  }
  if ("message" in input) {
    validateMessageInto(input.message, `${path}.message`, errors);
  }
  checkOptionalString(input, "timestamp", path, errors);
}
function validateTaskInto(input, path, errors) {
  if (!isPlainObject(input)) {
    errors.push(`${path}: expected object`);
    return;
  }
  rejectUnknownKeys(input, TASK_KEYS, path, errors);
  if (typeof input.id !== "string" || input.id.length === 0) {
    errors.push(`${path}.id: required non-empty string`);
  }
  if (!("status" in input)) {
    errors.push(`${path}.status: required`);
  } else {
    validateStatusInto(input.status, `${path}.status`, errors);
  }
  checkOptionalString(input, "contextId", path, errors);
  if ("artifacts" in input) {
    if (!Array.isArray(input.artifacts)) {
      errors.push(`${path}.artifacts: expected array`);
    } else {
      input.artifacts.forEach(
        (a, i) => validateArtifactInto(a, `${path}.artifacts[${i}]`, errors)
      );
    }
  }
  if ("history" in input) {
    if (!Array.isArray(input.history)) {
      errors.push(`${path}.history: expected array`);
    } else {
      input.history.forEach(
        (m, i) => validateMessageInto(m, `${path}.history[${i}]`, errors)
      );
    }
  }
  checkOptionalObject(input, "metadata", path, errors);
}
function validateA2aMessage(input) {
  const errors = [];
  validateMessageInto(input, "message", errors);
  return errors.length === 0 ? { valid: true, value: input, errors: [] } : { valid: false, value: null, errors };
}
function validateA2aTask(input) {
  const errors = [];
  validateTaskInto(input, "task", errors);
  return errors.length === 0 ? { valid: true, value: input, errors: [] } : { valid: false, value: null, errors };
}
function describeGithubCredentialScope(scope) {
  if (!scope) return "unknown";
  return scope.mode === "all" ? "all repositories in the organization" : `[${scope.repos.join(", ")}]`;
}
var A2A_PROTOCOL_LIMITS = {
  ordinaryFrameBytes: 65536,
  taskCreateOuterFrameBytes: 327680,
  taskUpdateOuterFrameBytes: 1572864,
  taskCreateInputBytes: 262144,
  taskCreateEnvelopeBytes: 65536,
  identifierBytes: 256,
  messageTextBytes: 16384,
  messagePartsBytes: 65536,
  artifactsPerUpdate: 50,
  artifactLabelBytes: 256,
  artifactValueBytes: 2048,
  taskUpdateResultBytes: 1048576,
  diagnosticsPerUpdate: 16,
  diagnosticsBytesPerUpdate: 8192
};
var A2A_TASK_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
var DECIMAL_REVISION_RE = /^[1-9][0-9]*$/;
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
var CANONICAL_FRAMEWORKS = /* @__PURE__ */ new Set([
  "claude_code",
  "codex",
  "openclaw",
  "hermes"
]);
var HANDLER_STATES = /* @__PURE__ */ new Set([
  "current",
  "outdated_unedited",
  "owner_modified",
  "example_scaffold",
  "not_installed_apply_pending",
  "not_installed_custom",
  "missing_deleted",
  "custom_no_reference",
  "not_reported"
]);
function isPlainObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasOnlyKeys(value, allowed) {
  const keySet = new Set(allowed);
  return Object.keys(value).every((key) => keySet.has(key));
}
function isNonEmptyString(value, maxBytes = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== "string" || value.length === 0) return false;
  const size = utf8ByteLength(value);
  return size !== null && size <= maxBytes;
}
function utf8ByteLength(value) {
  let size = 0;
  for (const char of value) {
    const codePoint = char.codePointAt(0);
    if (codePoint >= 55296 && codePoint <= 57343) return null;
    if (codePoint <= 127) size += 1;
    else if (codePoint <= 2047) size += 2;
    else if (codePoint <= 65535) size += 3;
    else size += 4;
  }
  return size;
}
function unicodeScalarCompare(left, right) {
  const a = [...left].map((char) => char.codePointAt(0));
  const b = [...right].map((char) => char.codePointAt(0));
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index])
      return a[index] - b[index];
  }
  return a.length - b.length;
}
function conservativeJsonStringBudget(value) {
  let size = 2;
  for (const char of value) {
    const codePoint = char.codePointAt(0);
    if (codePoint >= 55296 && codePoint <= 57343) return null;
    if (codePoint <= 31) size += 6;
    else if (codePoint === 34 || codePoint === 92) size += 2;
    else {
      const bytes = utf8ByteLength(char);
      if (bytes === null) return null;
      size += bytes;
    }
  }
  return size;
}
function conservativeJsonSizeBudget(value) {
  const ancestors = /* @__PURE__ */ new WeakSet();
  const visit = (current) => {
    if (current === null) return 4;
    if (typeof current === "boolean") return current ? 4 : 5;
    if (typeof current === "number")
      return Number.isFinite(current) ? 24 : null;
    if (typeof current === "string")
      return conservativeJsonStringBudget(current);
    if (typeof current !== "object") return null;
    if (ancestors.has(current)) return null;
    ancestors.add(current);
    try {
      if (Array.isArray(current)) {
        let size2 = 2 + Math.max(0, current.length - 1);
        for (const item of current) {
          const itemSize = visit(item);
          if (itemSize === null) return null;
          size2 += itemSize;
        }
        return size2;
      }
      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(current).length > 0) {
        return null;
      }
      const object = current;
      const keys = Object.keys(object).sort(unicodeScalarCompare);
      let size = 2 + Math.max(0, keys.length - 1);
      for (const key of keys) {
        const keySize = conservativeJsonStringBudget(key);
        const itemSize = visit(object[key]);
        if (keySize === null || itemSize === null) return null;
        size += keySize + 1 + itemSize;
      }
      return size;
    } catch {
      return null;
    } finally {
      ancestors.delete(current);
    }
  };
  return visit(value);
}
function serializedJsonByteLength(value) {
  try {
    const serialized = JSON.stringify(value);
    return serialized === void 0 ? null : utf8ByteLength(serialized);
  } catch {
    return null;
  }
}
function a2aMessageTextWithinLimit(value) {
  return value.parts.every((part) => {
    if (part.text === void 0) return true;
    const size = utf8ByteLength(part.text);
    return size !== null && size <= A2A_PROTOCOL_LIMITS.messageTextBytes;
  });
}
function a2aArtifactWithinLimits(value) {
  if (value.name !== void 0 && (utf8ByteLength(value.name) === null || utf8ByteLength(value.name) > A2A_PROTOCOL_LIMITS.artifactLabelBytes)) {
    return false;
  }
  return value.parts.every((part) => {
    if (part.text !== void 0 && (utf8ByteLength(part.text) === null || utf8ByteLength(part.text) > A2A_PROTOCOL_LIMITS.artifactValueBytes)) {
      return false;
    }
    if (part.url !== void 0 && (utf8ByteLength(part.url) === null || utf8ByteLength(part.url) > A2A_PROTOCOL_LIMITS.artifactValueBytes)) {
      return false;
    }
    if (part.data !== void 0) {
      const size = typeof part.data === "string" ? utf8ByteLength(part.data) : conservativeJsonSizeBudget(part.data);
      if (size === null || size > A2A_PROTOCOL_LIMITS.artifactValueBytes) {
        return false;
      }
    }
    return true;
  });
}
function validA2aMessage(value, textLimit = false, partsLimit = false) {
  const result = validateA2aMessage(value);
  const partsBudget = result.valid ? serializedJsonByteLength(result.value.parts) : null;
  return result.valid && conservativeJsonSizeBudget(value) !== null && (!partsLimit || partsBudget !== null && partsBudget <= A2A_PROTOCOL_LIMITS.messagePartsBytes) && (!textLimit || a2aMessageTextWithinLimit(result.value));
}
function validA2aArtifact(value) {
  const task = validateA2aTask({
    id: "contract-validation",
    status: { state: "SUBMITTED" },
    artifacts: [value]
  });
  return task.valid && conservativeJsonSizeBudget(value) !== null && a2aArtifactWithinLimits(task.value.artifacts?.[0]);
}
function validTaskUpdateDiagnostics(value) {
  if (!Array.isArray(value) || value.length > A2A_PROTOCOL_LIMITS.diagnosticsPerUpdate)
    return false;
  let aggregate = 0;
  for (const item of value) {
    if (!isPlainObject2(item) || !hasOnlyKeys(item, ["kind", "reasonCode", "message", "details"]) || typeof item.kind !== "string" || !A2A_TASK_TYPE_PATTERN.test(item.kind) || item.reasonCode !== void 0 && typeof item.reasonCode !== "string" || item.message !== void 0 && typeof item.message !== "string" || item.details !== void 0 && !isPlainObject2(item.details))
      return false;
    const reasonBytes = item.reasonCode === void 0 ? 0 : utf8ByteLength(item.reasonCode);
    const messageBytes = item.message === void 0 ? 0 : utf8ByteLength(item.message);
    const detailsBytes = item.details === void 0 || Object.keys(item.details).length === 0 ? 0 : utf8ByteLength(JSON.stringify(item.details));
    if (reasonBytes === null || messageBytes === null || detailsBytes === null)
      return false;
    aggregate += reasonBytes + messageBytes + detailsBytes;
  }
  return aggregate <= A2A_PROTOCOL_LIMITS.diagnosticsBytesPerUpdate;
}
function isRevision(value) {
  return typeof value === "string" && DECIMAL_REVISION_RE.test(value);
}
function isTaskType(value) {
  return typeof value === "string" && A2A_TASK_TYPE_PATTERN.test(value);
}
function isDispatchEventContext(value) {
  if (!isPlainObject2(value) || !hasOnlyKeys(value, ["origin", "sender", "provider", "delivery_id"]) || !isPlainObject2(value.sender) || !hasOnlyKeys(value.sender, ["kind", "identity"]))
    return false;
  const sender = value.sender;
  if (value.origin === "send") {
    return (sender.kind === "user" || sender.kind === "agent") && typeof sender.identity === "string" && UUID_RE.test(sender.identity) && value.provider === void 0 && value.delivery_id === void 0;
  }
  return value.origin === "webhook" && sender.kind === "coordinator" && sender.identity === "spellguard" && isNonEmptyString(value.provider, A2A_PROTOCOL_LIMITS.identifierBytes) && isNonEmptyString(value.delivery_id, A2A_PROTOCOL_LIMITS.identifierBytes);
}
var DELIVERY_OUTCOMES = /* @__PURE__ */ new Set([
  "injected",
  "resumed",
  "ledger_only",
  "delivery_failed"
]);
function isDeliveryOutcome(value) {
  return typeof value === "string" && DELIVERY_OUTCOMES.has(value);
}
function isTaskTypeList(value) {
  return Array.isArray(value) && value.every(isTaskType);
}
function isBlockedTaskTypes(value) {
  return Array.isArray(value) && value.every(
    (entry) => isPlainObject2(entry) && hasOnlyKeys(entry, ["task_type", "cause"]) && isTaskType(entry.task_type) && isNonEmptyString(entry.cause, 500)
  );
}
function isHandlerInventory(value) {
  return Array.isArray(value) && value.every(
    (entry) => isPlainObject2(entry) && hasOnlyKeys(entry, [
      "task_type",
      "state",
      "path",
      "installed_hash",
      "current_hash",
      "dist_hash",
      "blocking_cause"
    ]) && isTaskType(entry.task_type) && typeof entry.state === "string" && HANDLER_STATES.has(entry.state) && isNonEmptyString(entry.path, 4096) && (entry.installed_hash === void 0 || isNonEmptyString(entry.installed_hash, 256)) && (entry.current_hash === void 0 || isNonEmptyString(entry.current_hash, 256)) && (entry.dist_hash === void 0 || isNonEmptyString(entry.dist_hash, 256)) && (entry.blocking_cause === void 0 || isNonEmptyString(entry.blocking_cause, 500))
  );
}
function isConfigApplication(value) {
  return isRevision(value.config_revision) && isTaskTypeList(value.applied_task_types) && isBlockedTaskTypes(value.blocked_task_types) && (value.superseded === void 0 || typeof value.superseded === "boolean");
}
function isMaintenanceApplication(value) {
  return isNonEmptyString(value.operation_id, 256) && (value.status === "applied" || value.status === "blocked") && isRevision(value.config_revision) && (value.reason === void 0 || isNonEmptyString(value.reason, 500));
}
var PUBLIC_TASK_RESPONSE_KEYS = [
  "id",
  "contextId",
  "organizationId",
  "senderKind",
  "senderAgentId",
  "senderUserId",
  "recipientAgentId",
  "originatingAgentId",
  "originatingAgentIdentity",
  "originatingSessionId",
  "framework",
  "type",
  "state",
  "artifactUrl",
  "metadata",
  "resultPayload",
  "deferred",
  "lastProgressAt",
  "lastSupervisionKeepaliveAt",
  "effectiveDeadlineAt",
  "workingTimeoutSeconds",
  "hasUnansweredWorkerMessage",
  "threadRecordCount",
  "threadWriteAttemptCount",
  "suppressedMessageCount",
  "suppressedProgressCount",
  "artifactCount",
  "terminalAt",
  "createdAt",
  "updatedAt"
];
var TASK_SUMMARY_RESPONSE_KEYS = [
  ...PUBLIC_TASK_RESPONSE_KEYS.filter(
    (key) => key !== "originatingAgentId" && key !== "originatingAgentIdentity" && key !== "originatingSessionId"
  ),
  "typeLabel",
  "stateLabel"
];
function nullableString(value) {
  return value === null || typeof value === "string";
}
function exactKeys(value, keys) {
  return Object.keys(value).length === keys.length && hasOnlyKeys(value, keys);
}
function validTaskResponseBase(value, summary) {
  const keys = summary ? TASK_SUMMARY_RESPONSE_KEYS : PUBLIC_TASK_RESPONSE_KEYS;
  return exactKeys(value, keys) && isNonEmptyString(value.id) && isNonEmptyString(value.contextId) && isNonEmptyString(value.organizationId) && (value.senderKind === "agent" || value.senderKind === "coordinator" || value.senderKind === "user") && nullableString(value.senderAgentId) && nullableString(value.senderUserId) && isNonEmptyString(value.recipientAgentId) && (summary || nullableString(value.originatingAgentId) && nullableString(value.originatingAgentIdentity) && nullableString(value.originatingSessionId)) && nullableString(value.framework) && isNonEmptyString(value.type) && A2A_TASK_STATES.includes(value.state) && nullableString(value.artifactUrl) && isPlainObject2(value.metadata) && typeof value.deferred === "boolean" && nullableString(value.lastProgressAt) && nullableString(value.lastSupervisionKeepaliveAt) && nullableString(value.effectiveDeadlineAt) && (value.workingTimeoutSeconds === null || typeof value.workingTimeoutSeconds === "number") && typeof value.hasUnansweredWorkerMessage === "boolean" && typeof value.threadRecordCount === "number" && typeof value.threadWriteAttemptCount === "number" && typeof value.suppressedMessageCount === "number" && typeof value.suppressedProgressCount === "number" && typeof value.artifactCount === "number" && nullableString(value.terminalAt) && isNonEmptyString(value.createdAt) && isNonEmptyString(value.updatedAt) && (!summary || isNonEmptyString(value.typeLabel) && isNonEmptyString(value.stateLabel));
}
function validatePublicTaskResponse(value) {
  return isPlainObject2(value) && validTaskResponseBase(value, false);
}
function validateTaskDetailResponse(value) {
  if (!isPlainObject2(value)) return false;
  const { thread, artifacts, diagnostics, ...summary } = value;
  return validTaskResponseBase(summary, true) && Array.isArray(thread) && Array.isArray(artifacts) && Array.isArray(diagnostics) && thread.every(validateTaskThreadResponse) && artifacts.every(validateTaskArtifactResponse) && diagnostics.every(validateTaskDiagnosticResponse);
}
function nonnegativeInteger(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
function validateTaskThreadResponse(value) {
  return isPlainObject2(value) && exactKeys(value, [
    "id",
    "sequence",
    "recordKind",
    "messageId",
    "senderRole",
    "senderKind",
    "senderAgentId",
    "senderAgentIdentity",
    "senderUserId",
    "senderUserIdentity",
    "senderDisplayName",
    "text",
    "parts",
    "postTerminal",
    "deliveryState",
    "deliveryReason",
    "terminalState",
    "terminalCause",
    "createdAt"
  ]) && isNonEmptyString(value.id) && nonnegativeInteger(value.sequence) && (value.recordKind === "progress" || value.recordKind === "message" || value.recordKind === "terminal") && nullableString(value.messageId) && (value.senderRole === null || value.senderRole === "USER" || value.senderRole === "AGENT") && (value.senderKind === null || value.senderKind === "agent" || value.senderKind === "user" || value.senderKind === "coordinator" || value.senderKind === "handler" || value.senderKind === "daemon") && nullableString(value.senderAgentId) && nullableString(value.senderAgentIdentity) && nullableString(value.senderUserId) && nullableString(value.senderUserIdentity) && nullableString(value.senderDisplayName) && nullableString(value.text) && typeof value.postTerminal === "boolean" && nullableString(value.deliveryState) && nullableString(value.deliveryReason) && (value.terminalState === null || A2A_TASK_STATES.includes(value.terminalState)) && (value.terminalCause === null || isPlainObject2(value.terminalCause)) && isNonEmptyString(value.createdAt);
}
function validateTaskArtifactResponse(value) {
  return isPlainObject2(value) && exactKeys(value, [
    "id",
    "artifactId",
    "sequence",
    "type",
    "value",
    "displayLabel",
    "metadata",
    "createdAt"
  ]) && isNonEmptyString(value.id) && isNonEmptyString(value.artifactId) && nonnegativeInteger(value.sequence) && isNonEmptyString(value.type) && typeof value.value === "string" && nullableString(value.displayLabel) && isPlainObject2(value.metadata) && isNonEmptyString(value.createdAt);
}
function validateTaskDiagnosticResponse(value) {
  return isPlainObject2(value) && exactKeys(value, [
    "id",
    "sequence",
    "kind",
    "reasonCode",
    "message",
    "details",
    "createdAt"
  ]) && isNonEmptyString(value.id) && nonnegativeInteger(value.sequence) && isNonEmptyString(value.kind) && nullableString(value.reasonCode) && nullableString(value.message) && isPlainObject2(value.details) && isNonEmptyString(value.createdAt);
}
function validateA2aAckResult(value) {
  if (!isPlainObject2(value) || typeof value.kind !== "string") return false;
  switch (value.kind) {
    case "task_update":
      return hasOnlyKeys(value, ["kind", "outcome", "response"]) && (value.outcome === "persisted" || value.outcome === "already_terminal" || value.outcome === "thread_bound_reached") && (value.response === void 0 || validatePublicTaskResponse(value.response));
    case "message":
      return hasOnlyKeys(value, ["kind", "outcome", "message_id", "response"]) && value.outcome === "persisted" && isNonEmptyString(value.message_id) && (value.response === void 0 || isPlainObject2(value.response) && exactKeys(value.response, ["messageId", "postTerminal"]) && isNonEmptyString(value.response.messageId) && typeof value.response.postTerminal === "boolean");
    case "task_create":
      return hasOnlyKeys(value, ["kind", "task", "outcome", "response"]) && validateA2aTask(value.task).valid && conservativeJsonSizeBudget(value.task) !== null && (value.outcome === void 0 || value.outcome === "created" || value.outcome === "duplicate" || value.outcome === "delivery_failed" || // Acceptance, not failure: the recipient box was asleep, the task is
      // durably parked and a wake was requested. The server emits this for
      // task_create; rejecting it drops the entire ack frame (see the
      // declared `A2aAckResult` union and the Go daemon's mirror).
      value.outcome === "pending_wake") && (value.response === void 0 || validatePublicTaskResponse(value.response));
    case "task_read":
      return hasOnlyKeys(value, ["kind", "task", "response"]) && validateA2aTask(value.task).valid && conservativeJsonSizeBudget(value.task) !== null && (value.response === void 0 || validateTaskDetailResponse(value.response));
    case "config_applied":
      return hasOnlyKeys(value, [
        "kind",
        "config_revision",
        "applied_task_types",
        "blocked_task_types",
        "superseded"
      ]) && isConfigApplication(value);
    case "maintenance":
      return hasOnlyKeys(value, [
        "kind",
        "operation_id",
        "status",
        "config_revision",
        "reason"
      ]) && isMaintenanceApplication(value);
    default:
      return false;
  }
}
function validateA2aContractFrame(value, direction) {
  if (!isPlainObject2(value) || typeof value.type !== "string") return false;
  const serverBase = direction === "server" && isNonEmptyString(value.seq) && isNonEmptyString(value.ts);
  const clientBase = direction === "client" && isNonEmptyString(value.client_msg_id, A2A_PROTOCOL_LIMITS.identifierBytes);
  switch (value.type) {
    case "a2a_task_dispatch":
      return serverBase && hasOnlyKeys(value, [
        "type",
        "seq",
        "ts",
        "task",
        "message",
        "framework",
        "recipient_agent_id",
        "sender_agent_id",
        "org_id",
        "event_context"
      ]) && isNonEmptyString(
        value.recipient_agent_id,
        A2A_PROTOCOL_LIMITS.identifierBytes
      ) && (value.sender_agent_id === void 0 || isNonEmptyString(
        value.sender_agent_id,
        A2A_PROTOCOL_LIMITS.identifierBytes
      )) && (value.org_id === void 0 || isNonEmptyString(
        value.org_id,
        A2A_PROTOCOL_LIMITS.identifierBytes
      )) && (value.framework === void 0 || typeof value.framework === "string" && CANONICAL_FRAMEWORKS.has(value.framework)) && (value.event_context === void 0 || isDispatchEventContext(value.event_context)) && validateA2aTask(value.task).valid && validateA2aMessage(value.message).valid;
    case "config_updated":
      return serverBase && hasOnlyKeys(value, [
        "type",
        "seq",
        "ts",
        "config",
        "triggers_rotation",
        "config_revision"
      ]) && isPlainObject2(value.config) && typeof value.triggers_rotation === "boolean" && isRevision(value.config_revision);
    case "a2a_maintenance":
      return serverBase && hasOnlyKeys(value, [
        "type",
        "seq",
        "ts",
        "operation_id",
        "action",
        "config_revision"
      ]) && isNonEmptyString(value.operation_id, 256) && value.action === "backfill" && isRevision(value.config_revision);
    case "a2a_config_applied":
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "config_revision",
        "applied_task_types",
        "blocked_task_types",
        "superseded"
      ]) && isConfigApplication(value);
    case "a2a_handler_inventory":
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "config_revision",
        "handlers"
      ]) && isRevision(value.config_revision) && isHandlerInventory(value.handlers);
    case "a2a_maintenance_result":
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "operation_id",
        "status",
        "config_revision",
        "reason"
      ]) && isMaintenanceApplication(value);
    case "a2a_supervision_keepalive":
    case "a2a_task_read":
    case "a2a_deferred_accepted":
      return clientBase && hasOnlyKeys(value, ["type", "client_msg_id", "taskId"]) && isNonEmptyString(value.taskId, A2A_PROTOCOL_LIMITS.identifierBytes);
    case "a2a_message_delivery":
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "taskId",
        "messageId",
        "reason",
        "outcome"
      ]) && isNonEmptyString(value.taskId, A2A_PROTOCOL_LIMITS.identifierBytes) && isNonEmptyString(
        value.messageId,
        A2A_PROTOCOL_LIMITS.identifierBytes
      ) && isDeliveryOutcome(value.outcome) && // A clean injection needs no explanation; every other terminal state
      // must name why, so no message ends as an unexplained failure.
      (value.outcome === "injected" ? value.reason === void 0 : isNonEmptyString(value.reason, A2A_PROTOCOL_LIMITS.identifierBytes));
    case "a2a_session_register":
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "session_id",
        "framework",
        "working_directory",
        "taskId"
      ]) && isNonEmptyString(value.session_id, 256) && typeof value.framework === "string" && CANONICAL_FRAMEWORKS.has(value.framework) && isNonEmptyString(value.working_directory, 4096) && (value.taskId === void 0 || isNonEmptyString(value.taskId, A2A_PROTOCOL_LIMITS.identifierBytes));
    case "a2a_task_create": {
      const messageBudget = conservativeJsonSizeBudget(value.message);
      const frameBudget = conservativeJsonSizeBudget(value);
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "recipient_agent_id",
        "task_type",
        "idempotency_key",
        "message",
        "originating_session_id"
      ]) && isNonEmptyString(
        value.recipient_agent_id,
        A2A_PROTOCOL_LIMITS.identifierBytes
      ) && isTaskType(value.task_type) && isNonEmptyString(value.idempotency_key, 256) && validA2aMessage(value.message, true) && messageBudget !== null && messageBudget <= A2A_PROTOCOL_LIMITS.taskCreateInputBytes && frameBudget !== null && frameBudget - messageBudget <= A2A_PROTOCOL_LIMITS.taskCreateEnvelopeBytes && (value.originating_session_id === void 0 || isNonEmptyString(value.originating_session_id, 256));
    }
    case "a2a_task_update": {
      const artifacts = value.artifacts;
      const artifact = value.artifact;
      const artifactsValid = artifacts === void 0 || Array.isArray(artifacts) && artifacts.every(validA2aArtifact);
      const artifactValid = artifact === void 0 || validA2aArtifact(artifact);
      const artifactCount = (artifact === void 0 ? 0 : 1) + (Array.isArray(artifacts) ? artifacts.length : 0);
      const resultBudget = value.result === void 0 ? 0 : conservativeJsonSizeBudget(value.result);
      return clientBase && hasOnlyKeys(value, [
        "type",
        "client_msg_id",
        "taskId",
        "state",
        "message",
        "artifact",
        "artifacts",
        "result",
        "diagnostics",
        "reasonSource",
        "deferred",
        "framework"
      ]) && isNonEmptyString(value.taskId, A2A_PROTOCOL_LIMITS.identifierBytes) && typeof value.state === "string" && A2A_TASK_STATES.includes(value.state) && (value.message === void 0 || validA2aMessage(value.message, true)) && artifactValid && artifactsValid && artifactCount <= A2A_PROTOCOL_LIMITS.artifactsPerUpdate && resultBudget !== null && resultBudget <= A2A_PROTOCOL_LIMITS.taskUpdateResultBytes && (value.diagnostics === void 0 || validTaskUpdateDiagnostics(value.diagnostics)) && // Present-or-absent, and 'handler' is the ONLY admissible value: a
      // daemon-authored reason is the default, so there is no positive daemon
      // marker to accept — anything else is drift and fails the whole frame.
      (value.reasonSource === void 0 || value.reasonSource === "handler") && (value.deferred === void 0 || value.deferred === true && value.state === "WORKING") && (value.framework === void 0 || typeof value.framework === "string" && CANONICAL_FRAMEWORKS.has(value.framework));
    }
    case "a2a_message": {
      const common = validA2aMessage(value.message, true, true) && isNonEmptyString(
        value.recipient_agent_id,
        A2A_PROTOCOL_LIMITS.identifierBytes
      ) && (value.sender_agent_id === void 0 || isNonEmptyString(
        value.sender_agent_id,
        A2A_PROTOCOL_LIMITS.identifierBytes
      )) && (value.framework === void 0 || typeof value.framework === "string" && CANONICAL_FRAMEWORKS.has(value.framework)) && (value.target_session_id === void 0 || isNonEmptyString(value.target_session_id, 256));
      if (direction === "client") {
        return clientBase && hasOnlyKeys(value, [
          "type",
          "client_msg_id",
          "message",
          "recipient_agent_id",
          "sender_agent_id",
          "framework",
          "target_session_id"
        ]) && common;
      }
      return serverBase && hasOnlyKeys(value, [
        "type",
        "seq",
        "ts",
        "message",
        "recipient_agent_id",
        "sender_agent_id",
        "framework",
        "org_id",
        "target_session_id"
      ]) && common && (value.org_id === void 0 || isNonEmptyString(value.org_id, A2A_PROTOCOL_LIMITS.identifierBytes));
    }
    default:
      return false;
  }
}
function isGeneralizedServerEnvelopeValid(obj) {
  if (obj.type === "ack" && obj.result !== void 0) {
    return validateA2aAckResult(obj.result);
  }
  if (obj.type === "config_updated" && obj.config_revision !== void 0) {
    return validateA2aContractFrame(obj, "server");
  }
  if (obj.type === "a2a_maintenance") {
    return validateA2aContractFrame(obj, "server");
  }
  if (obj.type === "a2a_task_dispatch") {
    return validateA2aContractFrame(obj, "server");
  }
  if (obj.type === "a2a_message") {
    return validateA2aContractFrame(obj, "server");
  }
  return true;
}
var KNOWN_SERVER_FRAME_TYPES = /* @__PURE__ */ new Set([
  "hello",
  "credential_delivered",
  "credential_rotated",
  "credential_revoked",
  "github_grants_bundle",
  "github_grants_commit_confirmed",
  "config_updated",
  "ack",
  "error",
  "resume_window_exceeded",
  "login_code",
  "login_restart",
  "slack_event",
  "slack_event_blocked",
  "teams_activity",
  "teams_activity_blocked",
  // A2A collaboration-plane down frames (Task T2). `a2a_message` is
  // bidirectional; this is its server→box direction.
  "a2a_task_dispatch",
  "a2a_message",
  "a2a_maintenance"
]);
var A2A_FRAME_TYPES = /* @__PURE__ */ new Set([
  "a2a_config_applied",
  "a2a_deferred_accepted",
  "a2a_message_delivery",
  "a2a_handler_inventory",
  "a2a_maintenance",
  "a2a_maintenance_result",
  "a2a_task_dispatch",
  "a2a_task_update",
  "a2a_message",
  "a2a_session_register",
  "a2a_supervision_keepalive",
  "a2a_task_create",
  "a2a_task_read"
]);
function parseServerFrame(text) {
  if (typeof text !== "string" || text.length === 0) return null;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw;
  if (typeof obj.type !== "string") return null;
  if (!KNOWN_SERVER_FRAME_TYPES.has(obj.type)) return null;
  if (obj.type === "github_grants_bundle") {
    if (!isGithubGrantsBundle(obj)) return null;
    return obj;
  }
  if (obj.type === "github_grants_commit_confirmed") {
    if (!hasOnlyKeys(obj, [
      "type",
      "protocol_version",
      "seq",
      "ts",
      "delivery_id",
      "grant_set_revision"
    ]) || obj.protocol_version !== "5" || typeof obj.seq !== "string" || typeof obj.ts !== "string" || typeof obj.delivery_id !== "string" || !UUID_RE.test(obj.delivery_id) || !isRevision(obj.grant_set_revision))
      return null;
    return obj;
  }
  if (A2A_FRAME_TYPES.has(obj.type) && conservativeJsonSizeBudget(obj) === null)
    return null;
  if (obj.type === "login_code") {
    if (typeof obj.code !== "string" || obj.code.length === 0) return null;
  }
  if (!isGeneralizedServerEnvelopeValid(obj)) return null;
  if (!isA2aServerPayloadValid(obj)) return null;
  return obj;
}
var GITHUB_GRANT_MEMBER_KEYS = [
  "grant_id",
  "installation_record_id",
  "credential_id",
  "scoped_token_id",
  "agent_id",
  "provider",
  "kind",
  "status",
  "grant_revision",
  "grant_set_revision",
  "github_org_login",
  "github_org_display_name",
  "installation_id",
  "expires_at",
  "scoped_token",
  "access",
  "scope",
  "provider_data"
];
var GITLAB_GRANT_MEMBER_KEYS = [
  ...GITHUB_GRANT_MEMBER_KEYS,
  "host",
  "path_prefix"
];
var GITLAB_HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
var PATH_SEGMENT_RE = /^[a-z0-9._-]+$/;
function isValidGitlabGrantHost(value) {
  if (typeof value !== "string") return false;
  if (value === "github.com" || value === "gist.github.com" || !GITLAB_HOST_RE.test(value)) {
    return false;
  }
  const labels = value.split(".");
  if (labels.length < 2) return false;
  return labels.every(
    (label) => label.length >= 1 && label.length <= 63 && !label.startsWith("-") && !label.endsWith("-")
  );
}
function isValidCanonicalPathSegment(segment) {
  return PATH_SEGMENT_RE.test(segment) && segment !== "." && segment !== "..";
}
function isValidGitlabPathPrefix(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value !== value.toLowerCase()) return false;
  if (value.startsWith("/") || value.endsWith("/")) return false;
  return value.split("/").every(isValidCanonicalPathSegment);
}
function isGithubGrantsBundle(value) {
  if (!hasOnlyKeys(value, [
    "type",
    "protocol_version",
    "seq",
    "ts",
    "delivery_id",
    "grant_set_revision",
    "credentials"
  ]) || value.protocol_version !== "5" || typeof value.seq !== "string" || typeof value.ts !== "string" || typeof value.delivery_id !== "string" || !UUID_RE.test(value.delivery_id) || !isRevision(value.grant_set_revision) || !Array.isArray(value.credentials))
    return false;
  const grantIds = /* @__PURE__ */ new Set();
  const installationIds = /* @__PURE__ */ new Set();
  const credentialIds = /* @__PURE__ */ new Set();
  const scopedTokenIds = /* @__PURE__ */ new Set();
  const forgeInstallationIds = /* @__PURE__ */ new Set();
  const locations = /* @__PURE__ */ new Set();
  let memberAgentId;
  for (const raw of value.credentials) {
    if (!isPlainObject2(raw)) return false;
    const provider = raw.provider;
    if (provider !== "github" && provider !== "gitlab") return false;
    const isGitlab = provider === "gitlab";
    const scope = raw.scope;
    const providerData = raw.provider_data;
    if (!hasOnlyKeys(
      raw,
      isGitlab ? GITLAB_GRANT_MEMBER_KEYS : GITHUB_GRANT_MEMBER_KEYS
    ) || raw.kind !== "issued" || raw.status !== "valid" || typeof raw.grant_id !== "string" || !UUID_RE.test(raw.grant_id) || typeof raw.installation_record_id !== "string" || !UUID_RE.test(raw.installation_record_id) || typeof raw.credential_id !== "string" || !UUID_RE.test(raw.credential_id) || // NOT a UUID, unlike the four relational ids around it. This is GitHub's
    // INSTALLATION-TOKEN id — a number the mint path stringifies
    // (`scopedTokenId()` in `services/github/github-api.ts`) into the `text`
    // column `credentials.scoped_token_id`; real rows look like `5249971925`
    // (or `glpat_<tokenId>` for GitLab).
    // A UUID test here rejected every bundle the server actually sends, so a
    // marked agent's credential store stayed empty and git kept 401ing. It is
    // an OPAQUE identifier everywhere else in the codebase (the API contract
    // types it `z.string().min(1)`), and it is validated as one here: present,
    // a string, non-empty. Uniqueness within the bundle is still enforced
    // below.
    typeof raw.scoped_token_id !== "string" || raw.scoped_token_id.length === 0 || typeof raw.agent_id !== "string" || !UUID_RE.test(raw.agent_id) || !isRevision(raw.grant_revision) || raw.grant_set_revision !== value.grant_set_revision || typeof raw.github_org_login !== "string" || raw.github_org_login.length === 0 || typeof raw.github_org_display_name !== "string" || raw.github_org_display_name.trim().length === 0 || typeof raw.installation_id !== "number" || !Number.isSafeInteger(raw.installation_id) || raw.installation_id <= 0 || typeof raw.expires_at !== "string" || !Number.isFinite(Date.parse(raw.expires_at)) || typeof raw.scoped_token !== "string" || raw.scoped_token.length === 0 || !["read", "write"].includes(raw.access) || !isPlainObject2(scope) || !isPlainObject2(providerData) || !hasOnlyKeys(providerData, [
      "github_user_id",
      "github_login",
      "github_user_email",
      "git_author_name",
      "git_author_email"
    ]) || typeof providerData.github_user_id !== "number" || !Number.isSafeInteger(providerData.github_user_id) || // Strictly positive: no GitHub/GitLab account has id 0, and 0 is
    // precisely the placeholder a missing identity used to produce
    // server-side. The plugins write this into the box's real git config, so
    // a bundle whose committer resolves to nobody is refused at the boundary.
    providerData.github_user_id <= 0 || typeof providerData.github_login !== "string" || providerData.github_login.trim().length === 0 || !(providerData.github_user_email === null || typeof providerData.github_user_email === "string") || typeof providerData.git_author_name !== "string" || providerData.git_author_name.trim().length === 0 || typeof providerData.git_author_email !== "string" || providerData.git_author_email.trim().length === 0)
      return false;
    const owner = raw.github_org_login;
    let locationKey;
    let validScope;
    if (isGitlab) {
      if (!isValidGitlabGrantHost(raw.host) || !isValidGitlabPathPrefix(raw.path_prefix) || owner.toLowerCase() !== raw.path_prefix) {
        return false;
      }
      const prefix = raw.path_prefix;
      validScope = scope.mode === "all" && hasOnlyKeys(scope, ["mode"]) || scope.mode === "selected" && hasOnlyKeys(scope, ["mode", "repository_names"]) && Array.isArray(scope.repository_names) && scope.repository_names.length > 0 && scope.repository_names.every((name) => {
        if (typeof name !== "string" || name !== name.toLowerCase())
          return false;
        if (!name.startsWith(`${prefix}/`)) return false;
        const parts = name.split("/");
        return parts.length >= 2 && parts.every(isValidCanonicalPathSegment);
      }) && new Set(scope.repository_names).size === scope.repository_names.length;
      locationKey = `${raw.host}/${prefix}`;
    } else {
      validScope = scope.mode === "all" && hasOnlyKeys(scope, ["mode"]) || scope.mode === "selected" && hasOnlyKeys(scope, ["mode", "repository_names"]) && Array.isArray(scope.repository_names) && scope.repository_names.length > 0 && scope.repository_names.every((name) => {
        if (typeof name !== "string" || name !== name.toLowerCase())
          return false;
        const parts = name.split("/");
        return parts.length === 2 && parts[0] === owner.toLowerCase() && parts[1].length > 0;
      }) && new Set(scope.repository_names).size === scope.repository_names.length;
      locationKey = `github.com/${owner.toLowerCase()}`;
    }
    if (!validScope) return false;
    const forgeInstallationKey = `${provider}:${raw.installation_id}`;
    if (grantIds.has(raw.grant_id) || installationIds.has(raw.installation_record_id) || credentialIds.has(raw.credential_id) || scopedTokenIds.has(raw.scoped_token_id) || forgeInstallationIds.has(forgeInstallationKey) || memberAgentId !== void 0 && memberAgentId !== raw.agent_id || locations.has(locationKey))
      return false;
    grantIds.add(raw.grant_id);
    installationIds.add(raw.installation_record_id);
    credentialIds.add(raw.credential_id);
    scopedTokenIds.add(raw.scoped_token_id);
    forgeInstallationIds.add(forgeInstallationKey);
    memberAgentId = raw.agent_id;
    locations.add(locationKey);
  }
  return true;
}
function isA2aServerPayloadValid(obj) {
  if (obj.type === "a2a_task_dispatch") {
    return validateA2aTask(obj.task).valid && validateA2aMessage(obj.message).valid && conservativeJsonSizeBudget(obj.task) !== null && conservativeJsonSizeBudget(obj.message) !== null;
  }
  if (obj.type === "a2a_message") {
    return validA2aMessage(obj.message, true, true) && conservativeJsonSizeBudget(obj.message) !== null;
  }
  return true;
}
var AGENT_CONTROL_CLOSE_CODES = {
  NORMAL: 1e3,
  INTERNAL_ERROR: 1011,
  BOOTSTRAP_ERROR: 4400,
  AUTH_FAILED: 4401,
  AGENT_OWNERSHIP: 4403,
  RESUME_WINDOW_EXCEEDED: 4413,
  /**
   * The channel displaced a registered socket that had stopped answering the
   * keepalive, so a newcomer could take the single-socket slot (S2).
   *
   * Distinct from `ALREADY_CONNECTED` because it points the OTHER way: 4429
   * tells a newcomer "someone live is already here", while this tells an
   * incumbent "you look dead and have been replaced". It is deliberately NOT
   * fatal to the client — a socket that receives it either really is a zombie
   * whose process is gone, or is a live daemon that was mis-judged and must
   * reconnect rather than exit.
   */
  STALE_SOCKET: 4410,
  ALREADY_CONNECTED: 4429,
  /**
   * Set ONLY on a deliberate move/re-bootstrap rotation; the sole trigger
   * for the plugin self-wipe. The close reason string is one of
   * `AUTH_SUPERSEDED_CLOSE_REASONS` — use that constant to match on it.
   */
  AUTH_SUPERSEDED: 4409,
  /**
   * The agent is quarantined: its channel is suspended, not revoked (#1348).
   * Sent only to a client that advertised `AGENT_SUSPEND_CAPABILITY`; any
   * other gets AUTH_FAILED (4401). The client drops every credential it
   * placed, keeps its identity, and reconnects with backoff (30 s, doubling to
   * 5 min). A quarantined agent's capable reconnect is answered with this code
   * too, until a release lets the upgrade through and the normal resume
   * re-delivers what is still granted. The reason is
   * `AGENT_SUSPENDED_CLOSE_REASON`.
   */
  AGENT_SUSPENDED: 4423
  // A SERVER_TRANSIENT (4503) code is intentionally not declared here: the
  // server's transient-failure paths (storage put errors, missing DB handle,
  // serialization throws) log and fall through rather than emitting a close
  // code. A structured signal could be added later, paired with a
  // server-side emit site.
};
var AUTH_SUPERSEDED_CLOSE_REASONS = {
  ATTACHED_ELSEWHERE: "attached_elsewhere",
  REASSIGNED: "reassigned"
};
var AGENT_SUSPEND_CAPABILITY = "agent_suspend_v1";
var FATAL_CLOSE_CODES = /* @__PURE__ */ new Set([
  // 4400 BOOTSTRAP_ERROR is wired up server-side. Without listing it here,
  // partysocket would auto-reconnect after a bootstrap-terminal failure and
  // the client would never surface the real error to the setup flow.
  AGENT_CONTROL_CLOSE_CODES.BOOTSTRAP_ERROR,
  AGENT_CONTROL_CLOSE_CODES.AUTH_FAILED,
  AGENT_CONTROL_CLOSE_CODES.AGENT_OWNERSHIP
  // RESUME_WINDOW_EXCEEDED is intentionally NOT fatal — the protocol
  // contract says the client falls through to a fresh-bootstrap-style
  // recovery (reset cursor + projection, reconnect). The frame handler
  // (`case 'resume_window_exceeded'`) fast-forwards local state to the
  // server's `current_seq` and clears the projection; partysocket then
  // auto-reconnects, the next Resume passes the window check, and the
  // server's divergence detection emits admin_reissue for any live
  // credentials. Treating this as fatal here would kill the daemon and
  // force the user to re-run `/spellguard-setup` for a recoverable
  // condition.
]);
var AgentControlClient = class {
  constructor(opts) {
    this.opts = opts;
    this.#lastServerSeq = opts.initialLastServerSeq ?? "0";
    this.#knownCredentials = opts.initialKnownCredentials ?? [];
  }
  opts;
  #ps = null;
  /** Preserve wire order across async receiver durability hooks. */
  #messageChain = Promise.resolve();
  #closed = false;
  #lastServerSeq;
  #knownCredentials;
  /** True only for a connection whose query advertised `resume=always`. */
  #resumeAlwaysConnection = false;
  #firstConnect = true;
  #pendingRequests = /* @__PURE__ */ new Map();
  // Serializes refresh requests because `credential_delivered` carries no
  // `client_msg_id` correlation: with two requests in flight, the dispatcher
  // would resolve them out-of-order. This serialization can be dropped if the
  // protocol later grows an `in_response_to` correlation field.
  #refreshChain = Promise.resolve();
  // Redacted replay and the following divergence pass can announce the same
  // issued identity before its first refresh completes. Keep one refresh per
  // identity in flight so the second notice cannot rotate it again after the
  // first response settles.
  #redactedRefreshesInFlight = /* @__PURE__ */ new Set();
  // Rotation-fallback timers. Key = seq of the config_updated frame.
  // Cleared when a credential_rotated arrives before the 10s window expires.
  #rotationTimers = /* @__PURE__ */ new Map();
  // FIND-DA22 — keepalive heartbeat state. The timer fires every
  // heartbeatIntervalMs; #lastPongAt tracks the last observed 'pong' (clock
  // value, via the injectable #now()) so the timer can detect a zombie socket.
  #heartbeatTimer = null;
  #lastPongAt = 0;
  /** Consecutive HTTP-upgrade auth failures seen before a socket opens. */
  #consecutiveUpgradeAuthFailures = 0;
  /**
   * #1348: the last suspended (4423) wait, or null while the session is
   * healthy. A suspended reconnect still opens (hello, then 4423), so this
   * resets only on a frame past the hello, never on `open`.
   */
  #suspendedDelayMs = null;
  #suspendedTimer = null;
  /** Open the socket. Subsequent reconnects are automatic. */
  start() {
    if (this.#closed || this.#ps) return;
    const BaseImpl = this.opts.WebSocketImpl ?? WebSocket;
    const Impl = makeErrorSafeWebSocket(
      BaseImpl,
      this.opts.upgradeHeaders,
      (err) => this.#observeUpgradeError(err)
    );
    const apiBaseUrl = this.opts.apiBaseUrl.replace(/^https?:\/\//, "");
    const tls = this.opts.apiBaseUrl.startsWith("https://");
    const ps = new PartySocket({
      host: apiBaseUrl,
      protocol: tls ? "wss" : "ws",
      // basePath overrides partysocket's default `${prefix}/${party}/${room}`
      // path so the URL exactly matches our route mount
      // `/v1/agent-control/channel/:agent_id`. Must not start with a slash —
      // partysocket inserts the leading `/` between host and basePath.
      basePath: `v1/agent-control/channel/${this.opts.agentId}`,
      // Async URL provider — partysocket calls this on every reconnect
      // attempt, so freshly-rotated nonce-mode params reach the wire.
      // agent_secret is carried in the subprotocol header, not the URL
      // query, so secret-mode connections leave this empty.
      query: async () => this.#buildQuery(),
      // Secret-mode auth flows through Sec-WebSocket-Protocol. partysocket
      // calls this on every reconnect, so a rotated secret (after admin
      // rotation) reaches the wire on the next attempt.
      protocols: async () => this.#buildProtocols(),
      maxRetries: Number.POSITIVE_INFINITY,
      // Cap the backoff to keep reconnects responsive after long
      // hibernation windows.
      maxReconnectionDelay: this.opts.maxReconnectionDelayMs ?? 3e4,
      // FIND-DA24 — override partysocket's 4s default connectionTimeout. The
      // agent-control WS upgrade (cold DB lookup + bcrypt verify + DO
      // cold-start) routinely takes ~2–4s; a 4s abort-and-retry loop on a
      // slow-but-succeeding handshake is the root cause of the login-relay
      // connection flap. 20s default headroom; injectable via opts.
      connectionTimeout: this.opts.connectionTimeoutMs ?? 2e4,
      // Use the `ws` library on Node — partysocket's default targets
      // browsers.
      WebSocket: Impl
    });
    this.#ps = ps;
    ps.addEventListener("open", () => {
      this.#consecutiveUpgradeAuthFailures = 0;
      void this.#onOpen();
    });
    ps.addEventListener("message", (e) => {
      this.#messageChain = this.#messageChain.then(
        () => this.#handleMessage(e)
      );
    });
    ps.addEventListener("close", (event) => {
      this.#stopHeartbeat();
      const closeEvent = event;
      const code = closeEvent.code ?? 0;
      const reason = closeEvent.reason ?? "";
      if (code === AGENT_CONTROL_CLOSE_CODES.AUTH_SUPERSEDED) {
        const validReasons = new Set(
          Object.values(AUTH_SUPERSEDED_CLOSE_REASONS)
        );
        const cause = validReasons.has(
          reason
        ) ? reason : void 0;
        this.opts.onCredentialSuperseded?.(cause);
        this.close();
        return;
      }
      if (code === AGENT_CONTROL_CLOSE_CODES.AGENT_SUSPENDED) {
        this.#suspend(reason);
        return;
      }
      if (FATAL_CLOSE_CODES.has(code)) {
        this.opts.onFatalClose(code, reason);
        this.close();
      }
    });
    ps.addEventListener("error", (event) => {
      const wrapped = event;
      const err = event instanceof Error ? event : wrapped.error instanceof Error ? wrapped.error : new Error(
        `socket error: ${typeof wrapped.message === "string" && wrapped.message ? wrapped.message : String(event)}`
      );
      this.opts.onError?.(err);
    });
  }
  /**
   * #1348: the agent is quarantined. PartySocket has already queued its own
   * quick retry (its close handler reconnects before listeners run), so stop
   * it and reconnect on the suspended backoff instead. Identity stays.
   */
  #suspend(reason) {
    const ps = this.#ps;
    if (this.#closed || !ps) return;
    ps.close();
    const { initial, max } = this.opts.suspendedBackoffMs ?? {
      initial: 3e4,
      max: 3e5
    };
    const retryInMs = this.#suspendedDelayMs === null ? initial : Math.min(this.#suspendedDelayMs * 2, max);
    this.#suspendedDelayMs = retryInMs;
    if (this.#suspendedTimer) clearTimeout(this.#suspendedTimer);
    this.#suspendedTimer = setTimeout(() => {
      this.#suspendedTimer = null;
      if (!this.#closed && this.#ps === ps) ps.reconnect();
    }, retryInMs);
    this.#knownCredentials = [];
    void Promise.resolve().then(() => this.opts.onKnownCredentialsChanged?.([])).then(() => this.opts.onSuspended?.({ reason, retryInMs })).catch(
      (err) => this.opts.onError?.(
        err instanceof Error ? err : new Error(String(err))
      )
    );
  }
  #observeUpgradeError(err) {
    if (isUpgradeUnauthorized(err)) {
      this.#consecutiveUpgradeAuthFailures += 1;
      if (this.#consecutiveUpgradeAuthFailures >= 3) {
        this.opts.onFatalClose(
          AGENT_CONTROL_CLOSE_CODES.AUTH_FAILED,
          "http_upgrade_unauthorized"
        );
        this.close();
      }
      return;
    }
    this.#consecutiveUpgradeAuthFailures = 0;
  }
  /** Send a CredentialRequest and resolve after the durable response apply.
   *  V4 returns delivered descriptors; V5 resolves `[]` after its bundle hook
   *  commits. Times out if no matching response arrives within `timeoutMs`. */
  async requestRefresh(args, opts = {}) {
    if (!this.#ps) throw new Error("client not started");
    const next = this.#refreshChain.catch(() => void 0).then(() => this.#sendRefresh(args, opts));
    this.#refreshChain = next;
    return next;
  }
  async #sendRefresh(args, opts) {
    if (this.#closed) throw new Error("client_closed");
    if (!this.#ps) throw new Error("client not started");
    const clientMsgId = crypto.randomUUID();
    const timeoutMs = opts.timeoutMs ?? 3e4;
    return await new Promise((resolve7, reject) => {
      const timer = setTimeout(() => {
        this.#pendingRequests.delete(clientMsgId);
        reject(new Error("credential_request_timeout"));
      }, timeoutMs);
      this.#pendingRequests.set(clientMsgId, {
        resolve: resolve7,
        reject,
        timer,
        requestedProvider: args.provider,
        requestedReason: args.reason,
        // Carry the superseded id so the resolution path can prune it from
        // knownCredentials when the new credential is delivered.
        supersededProvider: args.provider,
        supersededScopedTokenId: args.superseded_scoped_token_id
      });
      this.#ps?.send(
        JSON.stringify({
          type: "credential_request",
          client_msg_id: clientMsgId,
          reason: args.reason,
          provider: args.provider,
          ...args.superseded_scoped_token_id ? {
            superseded_scoped_token_id: args.superseded_scoped_token_id
          } : {}
        })
      );
    });
  }
  /**
   * Fire-and-forget signal that the bot's inbound platform socket
   * (Slack/Teams/Discord) is up and it can actually reply. Sends a
   * `channel_ready` ClientFrame — the server persists `agents.channel_ready_at`
   * on first receipt and Acks via the existing `AckFrame`.
   *
   * This mirrors the inline `bootstrap_request`/`resume` send shape: it is
   * NOT routed through `#refreshChain` or the `#pendingRequests` map (there
   * is nothing to correlate — the server's Ack is observed by the existing
   * `case 'ack'` dispatcher and harmlessly ignored when no pending entry
   * matches). Guarded on `#ps` existing and `!#closed` so a call while the
   * agent-control socket is mid-reconnect/closed is a silent no-op (the
   * caller re-triggers on the next readiness event).
   */
  sendChannelReady(args) {
    if (this.#closed || !this.#ps) return;
    try {
      this.#ps.send(
        JSON.stringify({
          type: "channel_ready",
          client_msg_id: crypto.randomUUID(),
          ...args.reason ? { reason: args.reason } : {},
          ...args.platform ? { platform: args.platform } : {},
          ...args.metadata ? { metadata: args.metadata } : {}
        })
      );
    } catch {
    }
  }
  /**
   * REQ-003 (Task 17) — Fire-and-forget notification that the box's
   * headless login-relay state has changed. Sends a `login_relay_update`
   * ClientFrame up the control channel so the dashboard/broker can surface
   * the URL to the operator or record the outcome.
   *
   * NEG-001: this method accepts ONLY state/url/message — it carries NO
   * token, no code, and no secret material. The token stays on-box.
   *
   * Mirrors `sendChannelReady`: fire-and-forget, not routed through
   * `#refreshChain`, guarded on `#ps` + `!#closed` (silent no-op when the
   * socket is mid-reconnect).
   */
  sendLoginRelayUpdate(update) {
    if (this.#closed || !this.#ps) return;
    try {
      this.#ps.send(
        JSON.stringify({
          type: "login_relay_update",
          client_msg_id: crypto.randomUUID(),
          state: update.state,
          ...update.login_url ? { login_url: update.login_url } : {},
          ...update.message ? { message: update.message } : {},
          // T4.3 — carry the per-frame framework discriminator when the caller
          // (the multiplexed Go box daemon) supplies it. Omitted for the
          // single-framework Node daemon path so its frame stays byte-identical.
          ...update.framework ? { framework: update.framework } : {}
        })
      );
    } catch {
    }
  }
  /** Close the socket and stop reconnecting. */
  close() {
    this.#closed = true;
    if (this.#suspendedTimer) clearTimeout(this.#suspendedTimer);
    this.#suspendedTimer = null;
    this.#stopHeartbeat();
    for (const [, p] of this.#pendingRequests) {
      clearTimeout(p.timer);
      p.reject(new Error("client_closed"));
    }
    this.#pendingRequests.clear();
    for (const [, t] of this.#rotationTimers) clearTimeout(t);
    this.#rotationTimers.clear();
    try {
      this.#ps?.close();
    } catch {
    }
    this.#ps = null;
  }
  // ── internals ────────────────────────────────────────────────────────────
  /** Injectable monotonic-enough clock. Defaults to wall time. */
  #now() {
    return (this.opts.now ?? Date.now)();
  }
  /**
   * FIND-DA22 — start the application-level keepalive heartbeat.
   *
   * Called from `#onOpen` (a fresh socket starts the heartbeat). Sends a bare
   * `'ping'` every `heartbeatIntervalMs` and watches for the matching `'pong'`
   * (tracked in `#lastPongAt`). If a full interval+grace passes with no pong,
   * the socket is a zombie (the reconnect logic can't see it) and we force
   * `partysocket.reconnect()` ourselves. Stopped on every disconnect via
   * `#stopHeartbeat` and restarted by the next `#onOpen`.
   */
  #startHeartbeat() {
    this.#stopHeartbeat();
    this.#lastPongAt = this.#now();
    const intervalMs = this.opts.heartbeatIntervalMs ?? 25e3;
    const timeoutMs = this.opts.heartbeatTimeoutMs ?? 1e4;
    this.#heartbeatTimer = setInterval(() => {
      if (this.#closed || !this.#ps) return;
      if (this.#now() - this.#lastPongAt > intervalMs + timeoutMs) {
        this.#ps.reconnect();
        return;
      }
      try {
        this.#ps.send("ping");
      } catch {
      }
    }, intervalMs);
  }
  /** Stop the heartbeat timer (idempotent). */
  #stopHeartbeat() {
    if (this.#heartbeatTimer) {
      clearInterval(this.#heartbeatTimer);
      this.#heartbeatTimer = null;
    }
  }
  /**
   * REQ-010 — write the local "channel-ready" coordination marker once the
   * agent-control channel is established, but ONLY on a managed box: gated on
   * the `SPELLGUARD_CHANNEL_READY_MARKER` env var, which the Go managed-bootstrap
   * authors into the daemon's systemd unit (`internal/boxinstall/systemd.go`).
   * The Go orchestrator's no-false-online gate (`WaitForDaemonChannelReady`)
   * polls that exact path before running the authenticated git self-check; if
   * nothing writes it the gate times out (`daemon_channel_timeout`) on a real
   * box. Reading the path from the env (rather than re-deriving it in TS)
   * eliminates any TS-vs-Go path-derivation drift.
   *
   * This is a pure coordination signal — NOT a credential and NOT crypto. The
   * payload is a throwaway ISO timestamp. Best-effort by contract: when the env
   * var is unset (every non-managed/local consumer) it touches no filesystem,
   * and any fs error is routed to the logging hook and swallowed so a failed
   * marker write can never crash the daemon.
   */
  async #writeChannelReadyMarker() {
    const markerPath = process.env.SPELLGUARD_CHANNEL_READY_MARKER;
    if (!markerPath) return;
    try {
      await mkdir(dirname(markerPath), { recursive: true });
      await writeFile(markerPath, `${(/* @__PURE__ */ new Date()).toISOString()}
`, "utf8");
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }
  /**
   * #1348: the Resume capabilities. AGENT_SUSPEND_CAPABILITY is added only
   * when the plugin wired `onSuspended`, since only then does a suspension
   * drop what it placed; a client that can't must keep getting 4401.
   */
  #resumeCapabilities() {
    if (!this.opts.onSuspended) return this.opts.capabilities;
    return [...this.opts.capabilities ?? [], AGENT_SUSPEND_CAPABILITY];
  }
  async #buildQuery() {
    const creds = await this.opts.credentials();
    if (creds.mode === "secret") {
      this.#resumeAlwaysConnection = true;
      return {
        agent_secret: creds.agentSecret,
        resume: "always",
        ...creds.framework ? { framework: creds.framework } : {},
        ...this.opts.onSuspended ? { suspend: "1" } : {}
      };
    }
    this.#resumeAlwaysConnection = false;
    if (creds.mode === "managed-bootstrap") {
      return { nonce: creds.nonce };
    }
    return {
      nonce: creds.nonce,
      ct: creds.channelToken,
      orgId: creds.orgId,
      ...creds.agentName ? { agent_name: creds.agentName } : {}
    };
  }
  /**
   * Build the Sec-WebSocket-Protocol header value for secret-mode auth.
   * Format: `[<version>, agent-secret.<plaintext>]`. The server reads the
   * agent-secret protocol entry, validates it against the stored hashed
   * agent secret (with grace-window fallback), and does NOT echo a
   * subprotocol in the 101 response — the `ws` library accepts the connection
   * without subprotocol negotiation when the response omits the header.
   *
   * Returns `null` for nonce mode so partysocket sends no Sec-WebSocket-Protocol
   * header at all on first-run bootstrap.
   */
  async #buildProtocols() {
    const creds = await this.opts.credentials();
    if (creds.mode !== "secret") return null;
    return null;
  }
  async #onOpen() {
    if (!this.#ps) return;
    this.#lastPongAt = this.#now();
    this.#startHeartbeat();
    try {
      const r = this.opts.onConnect?.();
      if (r && typeof r.catch === "function") {
        r.catch((err) => {
          this.opts.onError?.(
            err instanceof Error ? err : new Error(String(err))
          );
        });
      }
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
    void this.#writeChannelReadyMarker();
    let creds;
    try {
      creds = await this.opts.credentials();
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    if (creds.mode === "managed-bootstrap") {
      this.#firstConnect = false;
      return;
    }
    const noStateYet = this.#lastServerSeq === "0" && this.#knownCredentials.length === 0;
    if (creds.mode === "nonce" && noStateYet && !creds.expectReBootstrap) {
      this.#firstConnect = false;
      if (!creds.agentName) {
        this.opts.onError?.(
          new Error(
            "agent-control: agent_name is required for bootstrap_request but was not provided by the credentials accessor. Ensure the caller passes agentName when starting in nonce mode."
          )
        );
        return;
      }
      this.#ps.send(
        JSON.stringify({
          type: "bootstrap_request",
          client_msg_id: crypto.randomUUID(),
          nonce: creds.nonce,
          agent_name: creds.agentName,
          ...creds.statementOfReason ? { statement_of_reason: creds.statementOfReason } : {},
          ...creds.framework ? { framework: creds.framework } : {}
        })
      );
      return;
    }
    this.#firstConnect = false;
  }
  /**
   * Send the Resume frame after Hello has been received and any
   * fresh-channel reset has been applied. Returns void; called from
   * `case 'hello'`.
   */
  #sendResumeIfApplicable() {
    if (!this.#ps || !this.#resumeAlwaysConnection) return;
    this.#ps.send(
      JSON.stringify({
        type: "resume",
        client_msg_id: crypto.randomUUID(),
        last_server_seq: this.#lastServerSeq,
        known_credentials: this.#knownCredentials,
        capabilities: this.#resumeCapabilities()
      })
    );
  }
  async #handleMessage(e) {
    const text = typeof e.data === "string" ? e.data : e.data.toString("utf-8");
    if (text === "pong") {
      this.#lastPongAt = this.#now();
      return;
    }
    const frame = parseServerFrame(text);
    if (frame === null) {
      this.opts.onError?.(
        new Error("agent-control: rejected malformed or unknown frame")
      );
      return;
    }
    if (frame.type !== "hello") this.#suspendedDelayMs = null;
    try {
      await this.#dispatch(frame);
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }
  /**
   * A V5 bundle is a complete authoritative GitHub set but carries no request
   * correlation id. Refresh requests are serialized, so at most one pending
   * request can match. A scoped refresh is satisfied only when the full set no
   * longer contains the superseded id; an unscoped manual issuance is
   * satisfied only by a secret-bearing set. The caller invokes this strictly
   * after the receiver's durable apply hook succeeds.
   */
  #settlePendingGithubGrantBundle(frame) {
    const activeIds = new Set(
      frame.credentials.map((credential) => credential.scoped_token_id)
    );
    for (const [id, pending] of this.#pendingRequests) {
      if (pending.requestedProvider !== "github") continue;
      const matches = pending.supersededScopedTokenId ? !activeIds.has(pending.supersededScopedTokenId) : pending.requestedReason === "manual" && frame.credentials.length > 0;
      if (!matches) continue;
      clearTimeout(pending.timer);
      if (pending.supersededScopedTokenId) {
        this.#dropKnownCredential(
          pending.supersededProvider,
          pending.supersededScopedTokenId
        );
      }
      pending.resolve([]);
      this.#pendingRequests.delete(id);
      break;
    }
  }
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: pure protocol-frame dispatcher; each case is a leaf delegating to a typed handler. Splitting per-case would scatter the seq-advancement / pending-resolution invariants this method enforces in one place.
  async #dispatch(frame) {
    switch (frame.type) {
      case "hello": {
        const hasStaleState = this.#lastServerSeq !== "0" || this.#knownCredentials.length > 0;
        if (frame.is_fresh_channel && hasStaleState) {
          this.#reportInfo(
            `agent-control: server signaled fresh channel; resetting cursor (was=${this.#lastServerSeq}, server=${frame.current_seq})`
          );
          const preResetKnown = this.#knownCredentials;
          this.#lastServerSeq = "0";
          this.#knownCredentials = [];
          await this.opts.onSeqAdvanced("0");
          await this.opts.onKnownCredentialsChanged?.([]);
          if (this.#ps && this.#resumeAlwaysConnection) {
            this.#ps.send(
              JSON.stringify({
                type: "resume",
                client_msg_id: crypto.randomUUID(),
                last_server_seq: "0",
                known_credentials: preResetKnown,
                capabilities: this.#resumeCapabilities()
              })
            );
          }
          return;
        }
        this.#sendResumeIfApplicable();
        return;
      }
      case "github_grants_bundle": {
        try {
          if (!this.opts.onGithubGrantsBundle) {
            throw new Error("github_grant_bundle_v1 handler is unavailable");
          }
          await this.opts.onGithubGrantsBundle(frame);
          this.#settlePendingGithubGrantBundle(frame);
          this.#ps?.send(
            JSON.stringify({
              type: "github_grants_applied",
              protocol_version: "5",
              client_msg_id: crypto.randomUUID(),
              delivery_id: frame.delivery_id,
              grant_set_revision: frame.grant_set_revision,
              applied: true
            })
          );
          await this.#advanceSeq(frame.seq);
        } catch (error) {
          this.#ps?.send(
            JSON.stringify({
              type: "github_grants_applied",
              protocol_version: "5",
              client_msg_id: crypto.randomUUID(),
              delivery_id: frame.delivery_id,
              grant_set_revision: frame.grant_set_revision,
              applied: false,
              error_code: "durable_apply_failed"
            })
          );
          throw error;
        }
        return;
      }
      case "github_grants_commit_confirmed":
        await this.opts.onGithubGrantsCommitConfirmed?.(frame);
        await this.#advanceSeq(frame.seq);
        return;
      case "credential_delivered": {
        const isBootstrapCause = frame.cause === "bootstrap" || frame.cause === "re_bootstrap";
        const incomplete = this.#incompleteCredentials(frame.credentials);
        if (!isBootstrapCause && await this.#handleIfIncomplete(
          frame.credentials,
          frame.seq,
          `credential_delivered{cause:'${frame.cause}'}`
        )) {
          return;
        }
        if (isBootstrapCause && incomplete.length > 0) {
          await this.#dropIncompleteKnownCredentials(incomplete);
        }
        const usableCredentials = incomplete.length > 0 ? frame.credentials.filter(
          (credential) => this.#credentialCarriesUsableSecret(credential)
        ) : frame.credentials;
        await this.opts.onCredentialDelivered(
          usableCredentials === frame.credentials ? frame : { ...frame, credentials: usableCredentials }
        );
        this.#trackKnownCredentials(usableCredentials);
        await this.#advanceSeq(frame.seq);
        if (isBootstrapCause) {
          this.#queueRefreshForBareIssued(frame.credentials);
          if (incomplete.some((credential) => credential.provider !== "github")) {
            this.#reportIncomplete(
              `credential_delivered{cause:'${frame.cause}'}`
            );
          }
        }
        if (frame.cause === "refresh_response" || frame.cause === "admin_reissue") {
          for (const [id, p] of this.#pendingRequests) {
            clearTimeout(p.timer);
            if (p.supersededScopedTokenId) {
              this.#dropKnownCredential(
                p.supersededProvider,
                p.supersededScopedTokenId
              );
            }
            p.resolve(frame.credentials);
            this.#pendingRequests.delete(id);
            break;
          }
        }
        return;
      }
      case "credential_rotated": {
        for (const [seq, t] of this.#rotationTimers) {
          clearTimeout(t);
          this.#rotationTimers.delete(seq);
        }
        const superseded = frame.superseded_scoped_token_id;
        if (await this.#handleIfIncomplete(
          frame.credentials,
          frame.seq,
          "credential_rotated",
          superseded
        )) {
          return;
        }
        await this.opts.onCredentialRotated?.(frame);
        if (superseded) {
          const supersededProvider = frame.credentials[0]?.provider;
          this.#dropKnownCredential(supersededProvider, superseded);
        }
        this.#trackKnownCredentials(frame.credentials);
        await this.#advanceSeq(frame.seq);
        for (const [id, p] of this.#pendingRequests) {
          clearTimeout(p.timer);
          if (p.supersededScopedTokenId) {
            this.#dropKnownCredential(
              p.supersededProvider,
              p.supersededScopedTokenId
            );
          }
          p.resolve(frame.credentials);
          this.#pendingRequests.delete(id);
          break;
        }
        return;
      }
      case "credential_revoked": {
        await this.opts.onCredentialRevoked?.(frame);
        const beforeRevoke = this.#knownCredentials.length;
        this.#knownCredentials = this.#knownCredentials.filter(
          (k) => !(k.provider === frame.provider && k.scoped_token_id === frame.scoped_token_id)
        );
        if (this.#knownCredentials.length !== beforeRevoke) {
          await this.opts.onKnownCredentialsChanged?.(this.#knownCredentials);
        }
        await this.#advanceSeq(frame.seq);
        await this.opts.onCredentialRevokeSettled?.(frame);
        return;
      }
      case "config_updated": {
        await this.opts.onConfigUpdated?.(frame);
        await this.#advanceSeq(frame.seq);
        if (frame.triggers_rotation) {
          const seq = frame.seq;
          const rotationMs = this.opts.rotationFallbackTimeoutMs ?? 1e4;
          const timer = setTimeout(() => {
            this.#rotationTimers.delete(seq);
            const known = this.#knownCredentials.filter(
              (k) => k.provider === frame.config.provider
            );
            for (const k of known.length > 0 ? known : [void 0]) {
              void this.requestRefresh({
                reason: "manual",
                provider: frame.config.provider,
                superseded_scoped_token_id: k?.scoped_token_id
              }).catch((err) => {
                if (err instanceof Error && err.message === "client_closed")
                  return;
                this.opts.onError?.(
                  err instanceof Error ? err : new Error(String(err))
                );
              });
            }
          }, rotationMs);
          this.#rotationTimers.set(seq, timer);
        }
        return;
      }
      case "ack": {
        const pending = this.#pendingRequests.get(frame.client_msg_id);
        if (pending) {
          if (!frame.ok) {
            clearTimeout(pending.timer);
            pending.reject(
              new Error(
                `${frame.error_code ?? "unknown"}: ${frame.error_message ?? ""}`
              )
            );
            this.#pendingRequests.delete(frame.client_msg_id);
          }
        }
        await this.#advanceSeq(frame.seq);
        return;
      }
      case "error": {
        for (const [id, p] of this.#pendingRequests) {
          clearTimeout(p.timer);
          p.reject(new Error(`${frame.code}: ${frame.message}`));
          this.#pendingRequests.delete(id);
          break;
        }
        this.opts.onError?.(
          new Error(`server: ${frame.code}: ${frame.message}`)
        );
        await this.#advanceSeq(frame.seq);
        return;
      }
      case "resume_window_exceeded": {
        this.#lastServerSeq = frame.current_seq;
        this.#knownCredentials = [];
        await this.opts.onSeqAdvanced(frame.current_seq);
        await this.opts.onKnownCredentialsChanged?.([]);
        this.opts.onError?.(
          new Error(
            `agent-control: server signaled resume_window_exceeded; cursor fast-forwarded to seq=${frame.current_seq}; reconnecting`
          )
        );
        return;
      }
      case "login_code": {
        await this.opts.onLoginCode?.(frame);
        return;
      }
      case "login_restart": {
        await this.opts.onLoginRestart?.(frame);
        return;
      }
      case "slack_event":
      case "slack_event_blocked":
      case "teams_activity":
      case "teams_activity_blocked": {
        this.#dispatchRelayFrame(frame);
        return;
      }
    }
  }
  /**
   * Fire-and-forget invocation of the relay-event handler. NEVER awaited on the
   * dispatch path (R5): a synchronous throw is caught, and a returned rejecting
   * promise gets a `.catch` — both route to `onError`, never to the socket or
   * the seq cursor. No-op when `onRelayEvent` is unwired (relay frame ignored).
   */
  #dispatchRelayFrame(frame) {
    const handler = this.opts.onRelayEvent;
    if (!handler) return;
    try {
      const r = handler(frame);
      if (r && typeof r.catch === "function") {
        r.catch((err) => {
          this.opts.onError?.(
            err instanceof Error ? err : new Error(String(err))
          );
        });
      }
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }
  /**
   * Settle a frame containing a provider-incomplete descriptor. Ring replay
   * strips GitHub `scoped_token`, Slack/Discord `botToken`, Teams `password`,
   * and OpenRouter `api_key`. Remove any prior projection entry durably, leave
   * the consuming destination untouched, advance the replay cursor, and queue
   * refresh only for the issued GitHub path.
   */
  async #handleIfIncomplete(creds, seq, logLabel, supersededId) {
    const incomplete = this.#incompleteCredentials(creds);
    if (incomplete.length === 0) return false;
    await this.#dropIncompleteKnownCredentials(incomplete);
    await this.#advanceSeq(seq);
    this.#reportIncomplete(logLabel);
    this.#queueRefreshForBareIssued(creds, supersededId);
    return true;
  }
  #credentialCarriesUsableSecret(credential) {
    const raw = credential;
    switch (credential.provider) {
      case "github":
        return typeof raw.scoped_token === "string" && raw.scoped_token.length > 0;
      case "slack":
      case "discord":
        return typeof raw.botToken === "string" && raw.botToken.length > 0;
      case "teams":
        return typeof raw.password === "string" && raw.password.length > 0;
      case "openrouter":
        return typeof raw.api_key === "string" && raw.api_key.length > 0;
      default:
        return true;
    }
  }
  #incompleteCredentials(credentials) {
    return credentials.filter(
      (credential) => !this.#credentialCarriesUsableSecret(credential)
    );
  }
  async #dropIncompleteKnownCredentials(credentials) {
    const identities = new Set(
      credentials.map((credential) => {
        const raw = credential;
        const id = raw.scoped_token_id ?? credential.credential_id;
        return `${credential.provider}\0${String(id)}`;
      })
    );
    const next = this.#knownCredentials.filter(
      (known) => !identities.has(`${known.provider}\0${known.scoped_token_id}`)
    );
    if (next.length === this.#knownCredentials.length) return;
    this.#knownCredentials = next;
    await this.opts.onKnownCredentialsChanged?.(this.#knownCredentials);
  }
  #reportInfo(message) {
    if (this.opts.onInfo) {
      this.opts.onInfo(message);
    } else {
      this.opts.onError?.(new Error(message));
    }
  }
  #reportIncomplete(logLabel) {
    this.#reportInfo(
      `agent-control: redacted/replay-incomplete ${logLabel} \u2014 preserving existing credential and awaiting authoritative hydration`
    );
  }
  /**
   * Queue a fire-and-forget `credential_request` for each ISSUED (github)
   * credential that arrived WITHOUT a `scoped_token`. Shared by the
   * redacted-replay path (`#handleIfIncomplete`) and the bootstrap/re_bootstrap
   * delivery path (where the descriptor is bare by design — see the C11 note
   * in `case 'credential_delivered'`). #refreshChain serializes concurrent
   * requests; `client_closed` / `client not started` rejections on teardown
   * are swallowed (a one-shot setup client closes right after settling, and the
   * daemon recovers the token via the steady-state divergence path).
   */
  #queueRefreshForBareIssued(creds, supersededId) {
    if (this.#closed || !this.#ps) return;
    for (const c of creds) {
      const effKind = c.kind ?? (c.provider === "github" ? "issued" : c.kind);
      if (effKind !== "issued") continue;
      const issued = c;
      if (issued.scoped_token) continue;
      const identity = supersededId ?? issued.scoped_token_id ?? issued.credential_id;
      const refreshKey = `${issued.provider}\0${identity}`;
      if (this.#redactedRefreshesInFlight.has(refreshKey)) continue;
      this.#redactedRefreshesInFlight.add(refreshKey);
      void this.requestRefresh({
        reason: "expiry",
        provider: issued.provider,
        superseded_scoped_token_id: identity
      }).catch((err) => {
        if (err instanceof Error && (err.message === "client_closed" || err.message === "client not started")) {
          return;
        }
        this.opts.onError?.(
          err instanceof Error ? err : new Error(String(err))
        );
      }).finally(() => {
        this.#redactedRefreshesInFlight.delete(refreshKey);
      });
    }
  }
  /**
   * Drop a single (provider, scoped_token_id) entry. Called from the
   * credential_rotated dispatch path before #trackKnownCredentials adds
   * the new entry, so the projection stays in lockstep with the server's
   * live row set across rotations.
   */
  #dropKnownCredential(provider, scopedTokenId) {
    const before = this.#knownCredentials.length;
    this.#knownCredentials = this.#knownCredentials.filter(
      (k) => !((provider === void 0 || k.provider === provider) && k.scoped_token_id === scopedTokenId)
    );
    if (this.#knownCredentials.length !== before) {
      void this.opts.onKnownCredentialsChanged?.(this.#knownCredentials);
    }
  }
  #trackKnownCredentials(creds) {
    const next = [...this.#knownCredentials];
    let changed = false;
    for (const c of creds) {
      const effKind = c.kind ?? (c.provider === "github" ? "issued" : c.kind);
      const trackingId = effKind === "issued" ? c.scoped_token_id ?? c.credential_id : c.credential_id;
      const idx = next.findIndex(
        (k) => k.provider === c.provider && k.scoped_token_id === trackingId
      );
      if (idx === -1) {
        next.push({ provider: c.provider, scoped_token_id: trackingId });
        changed = true;
      }
    }
    this.#knownCredentials = next;
    if (changed) {
      void this.opts.onKnownCredentialsChanged?.(this.#knownCredentials);
    }
  }
  async #advanceSeq(seq) {
    let nextN;
    let currentN;
    try {
      nextN = BigInt(seq);
      currentN = BigInt(this.#lastServerSeq);
    } catch {
      this.opts.onError?.(
        new Error(`agent-control: invalid seq value: ${String(seq)}`)
      );
      return;
    }
    if (nextN <= currentN) return;
    this.#lastServerSeq = seq;
    await this.opts.onSeqAdvanced(seq);
    try {
      this.#ps?.send(
        JSON.stringify({
          type: "ack",
          client_msg_id: crypto.randomUUID(),
          acked_seq: seq
        })
      );
    } catch {
    }
  }
};
function upgradeStatusOf(err) {
  if (typeof err !== "object" || err === null) return void 0;
  const e = err;
  for (const candidate of [
    e.statusCode,
    e.status,
    e.response?.statusCode,
    e.response?.status
  ]) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  return void 0;
}
function isUpgradeUnauthorized(err) {
  const status = upgradeStatusOf(err);
  if (status !== void 0) return status === 401;
  const message = typeof err === "object" && err !== null && "message" in err ? String(err.message ?? "") : String(err ?? "");
  return /\b(?:http|status(?:\s+code)?|code|response|upgrade|connection)\b[\s:=]*401\b/i.test(
    message
  ) || /\b401\s+unauthorized\b/i.test(message);
}
function makeErrorSafeWebSocket(Base, headers, onUpgradeError) {
  function Wrapped(url, protocols) {
    const ws = headers ? (
      // biome-ignore lint/suspicious/noExplicitAny: bridging to ws (url, protocols, options) signature (see above).
      new Base(url, protocols, { headers })
    ) : (
      // biome-ignore lint/suspicious/noExplicitAny: bridging to ws (url, protocols) signature (see above).
      new Base(url, protocols)
    );
    const observe = (value) => {
      const wrapped = value;
      const err = value instanceof Error ? value : wrapped.error instanceof Error ? wrapped.error : new Error(
        typeof wrapped.message === "string" ? wrapped.message : String(value)
      );
      onUpgradeError?.(err);
    };
    if (ws && typeof ws.on === "function") {
      ws.on("error", observe);
    } else if (ws && typeof ws.addEventListener === "function") {
      ws.addEventListener("error", observe);
    }
    return ws;
  }
  Wrapped.prototype = Base.prototype;
  return Wrapped;
}
var AGENT_GONE_HTTP_STATUSES = [401, 403, 404, 410];
function normalizeManagementBaseUrl(baseUrl) {
  let url = baseUrl;
  while (url.endsWith("/")) url = url.slice(0, -1);
  if (url.endsWith("/v1")) url = url.slice(0, -3);
  return url;
}
function isAgentGoneStatus(httpStatus) {
  return httpStatus !== void 0 && AGENT_GONE_HTTP_STATUSES.includes(httpStatus);
}
var USER_AGENT = "spellguard-plugin/0.1.0";
function createManagementClient(opts) {
  const baseFetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const retryDelay = opts.retryDelayMs ?? 1e3;
  const retryOn5xx = opts.retry ?? true;
  const retryingFetch = (async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    if (!retryOn5xx) return baseFetch(req);
    const first = await baseFetch(req.clone());
    if (first.status >= 500) {
      await new Promise((resolve7) => setTimeout(resolve7, retryDelay));
      return baseFetch(req);
    }
    return first;
  });
  const auth = {
    onRequest({ request }) {
      if ((opts.auth ?? "agent-secret") === "bearer") {
        request.headers.set("Authorization", `Bearer ${opts.agentSecret}`);
      } else {
        request.headers.set("X-Spellguard-Agent-Id", opts.agentId);
        request.headers.set("X-Spellguard-Agent-Secret", opts.agentSecret);
      }
      request.headers.set("User-Agent", USER_AGENT);
      return request;
    }
  };
  const client2 = createClient({
    // Strip a trailing slash AND a trailing `/v1` before appending `/v1`, so a
    // baseUrl of either `https://host` or `https://host/v1` (OpenClaw's docker
    // default carries `/v1`) yields a single `/v1`, never `/v1/v1`.
    baseUrl: `${normalizeManagementBaseUrl(opts.baseUrl)}/v1`,
    fetch: retryingFetch
  });
  client2.use(auth);
  return client2;
}
var PLUGIN_CONTRACT = {
  version: 1,
  configRoot: {
    envOverride: "XDG_CONFIG_HOME",
    defaultUnderHome: ".config/spellguard"
  },
  files: {
    config: "config.json",
    gitTokens: "git-tokens",
    agentsDir: "agents"
  },
  bins: {
    setup: "run-spellguard-setup.mjs",
    sessionStart: "run-session-start.mjs",
    daemon: "spellguard-credential-daemon.mjs"
  },
  installCacheGlob: "plugins/cache/*/spellguard/*/dist/bin",
  frameworks: [
    {
      canonical: "claude_code",
      pathSlug: "claude-code",
      homeRoot: ".claude",
      runtime: {
        kind: "node-plugin",
        launcher: "claude",
        pluginBins: true,
        gitHelper: "plugin-bundled"
      }
    },
    {
      canonical: "codex",
      pathSlug: "codex",
      homeRoot: ".codex",
      runtime: {
        kind: "node-plugin",
        launcher: "codex",
        pluginBins: true,
        gitHelper: "plugin-bundled"
      }
    },
    {
      canonical: "hermes",
      pathSlug: "hermes",
      homeRoot: ".hermes",
      credentialSnapshot: "credentials.json",
      runtime: {
        kind: "native-python",
        launcher: "hermes",
        pluginBins: false,
        gitHelper: "cli-owned"
      }
    },
    // The shared coding-agent plugin (packages/claude-code-plugin) under a
    // host profile. Grok Build and Copilot install it from the Spellguard
    // marketplace with their own plugin managers; Oh My Pi loads it as an
    // extension from the CLI-managed checkout under ~/.omp.
    {
      canonical: "grok_build",
      pathSlug: "grok-build",
      homeRoot: ".grok",
      runtime: {
        kind: "node-plugin",
        launcher: "grok",
        pluginBins: true,
        gitHelper: "plugin-bundled"
      },
      installCacheGlobs: [
        "plugins/cache/*/spellguard/*/dist/bin",
        "plugins/marketplaces/*/packages/claude-code-plugin/dist/bin"
      ],
      hookHost: "grok_build",
      aliases: ["cursor"]
    },
    {
      canonical: "oh_my_pi",
      pathSlug: "oh-my-pi",
      homeRoot: ".omp",
      runtime: {
        kind: "node-plugin",
        launcher: "omp",
        pluginBins: true,
        gitHelper: "plugin-bundled"
      },
      installCacheGlobs: [
        "spellguard-plugin/packages/claude-code-plugin/dist/bin"
      ],
      hookHost: "oh_my_pi"
    },
    {
      canonical: "copilot",
      pathSlug: "copilot",
      homeRoot: ".copilot",
      runtime: {
        kind: "node-plugin",
        launcher: "copilot",
        pluginBins: true,
        gitHelper: "plugin-bundled"
      },
      installCacheGlobs: ["installed-plugins/*/spellguard/dist/bin"],
      hookHost: "copilot"
    }
  ],
  reservedFrameworks: [
    {
      canonical: "antigravity",
      pathSlug: "antigravity",
      label: "Antigravity",
      aliases: []
    },
    { canonical: "devin", pathSlug: "devin", label: "Devin", aliases: [] },
    {
      canonical: "opencode",
      pathSlug: "opencode",
      label: "OpenCode",
      aliases: []
    },
    { canonical: "junie", pathSlug: "junie", label: "Junie", aliases: [] },
    { canonical: "kiro", pathSlug: "kiro", label: "Kiro", aliases: [] }
  ],
  configSchema: {
    required: ["agentId", "agentSecret", "spellguardBaseUrl"],
    resume: ["lastServerSeq", "knownCredentials"],
    githubCredentials: {
      shape: "map",
      keyedBy: "orgLoginLowercase",
      entryFields: [
        "scopedTokenId",
        "expiresAt",
        "scopedToken",
        "scopeSummary",
        "installationId",
        "revoked"
      ]
    }
  }
};
var MANAGED_MARKER_BASENAME = ".managed";
function spellguardRootDir(env = process.env, home = homedir()) {
  const xdg = env.XDG_CONFIG_HOME;
  return xdg ? join(xdg, "spellguard") : join(home, ".config", "spellguard");
}
function managedMarkerPath(root = spellguardRootDir()) {
  return join(root, MANAGED_MARKER_BASENAME);
}
function readManagedMarker(root = spellguardRootDir()) {
  const path = managedMarkerPath(root);
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    const e = err;
    if (e.code === "ENOENT") return { managed: false };
    return {
      managed: false,
      diagnostic: `managed marker unreadable at ${path}: ${e.message}`
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      managed: false,
      diagnostic: `managed marker corrupt at ${path}: ${err.message}`
    };
  }
  const marker = parsed;
  if (!marker || typeof marker !== "object" || typeof marker.agent_id !== "string" || marker.agent_id === "") {
    return {
      managed: false,
      diagnostic: `managed marker at ${path} missing agent_id`
    };
  }
  let stats;
  try {
    stats = statSync(path);
  } catch (err) {
    return {
      managed: false,
      diagnostic: `managed marker unstatable at ${path}: ${err.message}`
    };
  }
  const perm = stats.mode & 511;
  if (perm & 18) {
    return {
      managed: false,
      diagnostic: `managed marker at ${path} is group/world-writable (mode ${perm.toString(8)}); refusing to honor`
    };
  }
  const readerUid = typeof process.getuid === "function" ? process.getuid() : void 0;
  if (readerUid !== void 0 && readerUid !== 0 && typeof stats.uid === "number" && stats.uid !== 0 && stats.uid !== readerUid) {
    return {
      managed: false,
      diagnostic: `managed marker at ${path} owned by untrusted uid ${stats.uid} (reader uid ${readerUid}, not root); refusing to honor`
    };
  }
  return { marker, managed: true };
}
function isManagedBox(root = spellguardRootDir()) {
  return readManagedMarker(root).managed;
}

// ../coding-agent-core/src/lib/git-insteadof-rules.ts
var SSH_TO_HTTPS_INSTEADOF = [
  { key: "url.https://github.com/.insteadOf", value: "git@github.com:" },
  { key: "url.https://github.com/.insteadOf", value: "ssh://git@github.com/" }
];
function repoIdentityInsteadOf(repo) {
  const base = `https://github.com/${repo.owner}/${repo.repo}`;
  return [
    { key: `url.${base}.insteadOf`, value: base },
    { key: `url.${base}.pushInsteadOf`, value: base }
  ];
}
function extraHostHelperEntries(extraHosts, helperPath) {
  const entries = [];
  for (const host of extraHosts) {
    entries.push(
      { key: `credential.https://${host}.helper`, value: "" },
      { key: `credential.https://${host}.helper`, value: helperPath },
      { key: `credential.https://${host}.useHttpPath`, value: "true" }
    );
  }
  return entries;
}
function extraHostInsteadOf(extraHosts) {
  const entries = [];
  for (const host of extraHosts) {
    entries.push(
      { key: `url.https://${host}/.insteadOf`, value: `git@${host}:` },
      { key: `url.https://${host}/.insteadOf`, value: `ssh://git@${host}/` }
    );
  }
  return entries;
}
function sshRewriteEntries(repo, extraHosts) {
  const entries = [...SSH_TO_HTTPS_INSTEADOF];
  if (repo) entries.push(...repoIdentityInsteadOf(repo));
  if (extraHosts && extraHosts.length > 0) {
    entries.push(...extraHostInsteadOf(extraHosts));
  }
  return entries;
}
function isSshRewriteEnabled(env = process.env) {
  const raw = env.SPELLGUARD_SSH_REWRITE;
  if (raw === void 0 || raw.trim() === "") return true;
  return !/^(0|off|false|no)$/i.test(raw.trim());
}
function insteadOfGitConfigEnv(repo) {
  const entries = sshRewriteEntries(repo);
  const env = {
    GIT_CONFIG_COUNT: String(entries.length)
  };
  entries.forEach((entry, i) => {
    env[`GIT_CONFIG_KEY_${i}`] = entry.key;
    env[`GIT_CONFIG_VALUE_${i}`] = entry.value;
  });
  return env;
}

// ../coding-agent-core/src/lib/git-version-check.ts
import { execFileSync } from "node:child_process";
function parseGitVersion(stdout) {
  const m = stdout.match(/git version (\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}
function isGitVersionSupported(v) {
  if (v.major > 2) return true;
  if (v.major < 2) return false;
  return v.minor >= 31;
}
function detectGitVersion() {
  try {
    const out = execFileSync("git", ["--version"], { encoding: "utf-8" });
    return parseGitVersion(out);
  } catch {
    return null;
  }
}

// ../coding-agent-core/src/lib/platform-check.ts
function isPlatformSupported(info) {
  if (info.platform === "darwin") return { ok: true };
  if (info.platform === "linux") return { ok: true };
  if (info.platform === "win32") {
    return {
      ok: false,
      message: "Spellguard: Native Windows is not supported in MVP; please use WSL (Windows Subsystem for Linux)."
    };
  }
  return {
    ok: false,
    message: `Spellguard: unsupported platform "${info.platform}"; supported platforms are macOS, Linux, and WSL.`
  };
}

// ../coding-agent-core/src/lib/render-message.ts
var __renderedForTest = [];
function formatRenderLine(input) {
  const prefix = input.level === "error" ? "[spellguard error]" : input.level === "warn" ? "[spellguard warn]" : "[spellguard]";
  return input.detail ? `${prefix} ${input.message} \u2014 ${input.detail}` : `${prefix} ${input.message}`;
}
function renderMessage(input) {
  __renderedForTest.push(input);
  process.stderr.write(`${formatRenderLine(input)}
`);
}

// ../coding-agent-core/src/lib/ssh-remote-detect.ts
import { execFileSync as execFileSync2 } from "node:child_process";

// ../coding-agent-core/src/lib/git-remote-canonicalizer.ts
var GITHUB_HOST_ALIASES = /* @__PURE__ */ new Set(["github.com", "ssh.github.com"]);
function canonicalizeGitRemote(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const sshShortMatch = trimmed.match(
    /^git@([\w.-]+):([^/]+)\/(.+?)(?:\.git)?$/
  );
  if (sshShortMatch) {
    const host2 = sshShortMatch[1].toLowerCase();
    if (!GITHUB_HOST_ALIASES.has(host2)) return null;
    return {
      host: "github.com",
      owner: sshShortMatch[2].toLowerCase(),
      repo: sshShortMatch[3].toLowerCase(),
      isSsh: true
    };
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!GITHUB_HOST_ALIASES.has(host)) return null;
  const isSsh = url.protocol === "ssh:";
  if (!isSsh && url.protocol !== "https:" && url.protocol !== "http:")
    return null;
  const segments = url.pathname.replace(/^\/+/, "").split("/");
  if (segments.length < 2) return null;
  const [owner, repoRaw] = segments;
  if (!owner || !repoRaw) return null;
  const repo = repoRaw.replace(/\.git$/i, "");
  return {
    host: "github.com",
    owner: owner.toLowerCase(),
    repo: repo.toLowerCase(),
    isSsh
  };
}
var HOST_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
var SEGMENT_PATTERN = /^[a-z0-9._-]+$/;
function isGrantHost(host) {
  return HOST_PATTERN.test(host);
}
function isPathSegment(segment) {
  return SEGMENT_PATTERN.test(segment) && segment !== "." && segment !== "..";
}
function gitRoutingKey(host, pathPrefix) {
  return host === "github.com" ? pathPrefix : `${host}/${pathPrefix}`;
}
function trimAsciiWhitespace(value) {
  return value.replace(/^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g, "");
}
function normalizeGitPath(raw) {
  let path = trimAsciiWhitespace(raw).replace(/^\/+|\/+$/g, "");
  path = path.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (path.endsWith(".git")) path = path.slice(0, -4);
  const segments = path.split("/");
  if (segments.length < 2 || !segments.every(isPathSegment)) return null;
  return path;
}
var SCHEME_REMOTE_PATTERN = /^(https?|ssh):\/\/([^/?#]*)(\/[^?#]*)?$/i;
function parseGitRemote(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = trimAsciiWhitespace(raw);
  let host;
  let rawPath;
  let isSsh;
  const scp = /^git@([^:/]+):(.*)$/.exec(trimmed);
  if (scp) {
    host = scp[1];
    rawPath = scp[2];
    isSsh = true;
  } else {
    const match = SCHEME_REMOTE_PATTERN.exec(trimmed);
    if (!match) return null;
    const scheme = match[1].toLowerCase();
    const authority = match[2];
    rawPath = match[3] ?? "";
    isSsh = scheme === "ssh";
    const hostPort = authority.slice(authority.lastIndexOf("@") + 1);
    const colon = hostPort.indexOf(":");
    host = colon === -1 ? hostPort : hostPort.slice(0, colon);
    if (colon !== -1) {
      const port = hostPort.slice(colon + 1);
      const defaultPort = scheme === "https" ? "443" : "80";
      if (!/^[0-9]+$/.test(port)) return null;
      if (!isSsh && port !== defaultPort) return null;
    }
  }
  host = host.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (isSsh && host === "ssh.github.com") host = "github.com";
  if (!isGrantHost(host)) return null;
  const path = normalizeGitPath(rawPath);
  if (!path) return null;
  return { host, path, isSsh };
}

// ../coding-agent-core/src/lib/ssh-remote-parse.ts
var SCP_RE = /^[\w.-]+@([\w.-]+):([^/]+)\/([^/]+?)(?:\.git)?$/;
var SSH_URL_RE = /^ssh:\/\/[\w.-]+@([\w.-]+)\/([^/]+)\/([^/]+?)(?:\.git)?$/;
function parseSshRemote(remote) {
  if (typeof remote !== "string" || remote.length === 0) return null;
  const trimmed = remote.trim();
  let m = SCP_RE.exec(trimmed);
  if (m) {
    const [, , owner, repo] = m;
    if (owner && repo) return { owner, repo };
  }
  m = SSH_URL_RE.exec(trimmed);
  if (m) {
    const [, , owner, repo] = m;
    if (owner && repo) return { owner, repo };
  }
  return null;
}

// ../coding-agent-core/src/lib/ssh-remote-detect.ts
function detectSshRemoteFromOutput(output) {
  const lines = output.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const match = line.match(/^\S+\s+(\S+)\s+\(/);
    if (!match) continue;
    const url = match[1];
    const canon = canonicalizeGitRemote(url);
    if (canon?.isSsh) {
      return { hasSsh: true, sshRemoteUrl: url };
    }
    if (/^git@[\w.-]+:/.test(url) || url.startsWith("ssh://")) {
      return { hasSsh: true, sshRemoteUrl: url };
    }
  }
  return { hasSsh: false };
}
function detectSshRemote(cwd) {
  try {
    const out = execFileSync2("git", ["remote", "-v"], {
      encoding: "utf-8",
      cwd
    });
    return detectSshRemoteFromOutput(out);
  } catch {
    return { hasSsh: false };
  }
}
function detectSshRemoteAfterRewrite(cwd, repo) {
  try {
    const out = execFileSync2("git", ["remote", "-v"], {
      encoding: "utf-8",
      cwd,
      env: { ...process.env, ...insteadOfGitConfigEnv(repo) }
    });
    return detectSshRemoteFromOutput(out);
  } catch {
    return { hasSsh: true };
  }
}
function repoIdentityFromSshDetection(result) {
  if (!result.hasSsh || !result.sshRemoteUrl) return void 0;
  const parsed = parseSshRemote(result.sshRemoteUrl);
  return parsed ? { owner: parsed.owner, repo: parsed.repo } : void 0;
}

// src/lib/config-store.ts
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync as readFileSync2,
  readdirSync,
  renameSync,
  rmSync,
  statSync as statSync2,
  symlinkSync,
  writeFileSync,
  writeSync
} from "node:fs";
import { homedir as homedir2, platform } from "node:os";
import { dirname as dirname3, join as join3 } from "node:path";

// src/lib/hook-host.ts
import { dirname as dirname2, join as join2, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/claude-code-shell-tools.ts
var CLAUDE_CODE_SHELL_TOOLS = /* @__PURE__ */ new Set([
  "Bash",
  "PowerShell"
]);
function isClaudeCodeShellTool(toolName) {
  return CLAUDE_CODE_SHELL_TOOLS.has(toolName);
}

// src/lib/framework-slug.ts
var FRAMEWORK_SLUG = "claude-code";

// src/lib/hook-host.ts
var HOOK_HOST_ENV = "SPELLGUARD_HOOK_HOST";
var HOOK_HOSTS = {
  claude_code: {
    framework: "claude_code",
    pathSlug: FRAMEWORK_SLUG,
    label: "Claude Code",
    gitWiring: "env_file",
    output: "claude"
  },
  grok_build: {
    framework: "grok_build",
    pathSlug: "grok-build",
    label: "Grok Build",
    gitWiring: "command_prefix",
    output: "grok"
  },
  oh_my_pi: {
    framework: "oh_my_pi",
    pathSlug: "oh-my-pi",
    label: "Oh My Pi",
    gitWiring: "command_prefix",
    output: "omp"
  },
  copilot: {
    framework: "copilot",
    pathSlug: "copilot",
    label: "GitHub Copilot",
    gitWiring: "command_prefix",
    output: "copilot"
  }
};
function hookHostFrom(raw) {
  if (!raw) return null;
  const slug = raw.trim().toLowerCase().replace(/-/g, "_");
  return Object.hasOwn(HOOK_HOSTS, slug) ? slug : null;
}
function homeRootOf(framework) {
  return PLUGIN_CONTRACT.frameworks.find((f) => f.canonical === framework)?.homeRoot;
}
function defaultPluginRoot() {
  return resolve(dirname2(fileURLToPath(import.meta.url)), "..", "..");
}
function hostOfInstall(root) {
  const segments = root.split(sep);
  for (const framework of Object.keys(HOOK_HOSTS)) {
    if (framework === "claude_code") continue;
    const home = homeRootOf(framework);
    if (home && segments.includes(home)) return framework;
  }
  return null;
}
function currentHookHost(env = process.env, pluginRoot = defaultPluginRoot()) {
  const host = hookHostFrom(env[HOOK_HOST_ENV]) ?? hostOfInstall(pluginRoot) ?? "claude_code";
  return HOOK_HOSTS[host];
}
function hostEnvFile(env = process.env, host = currentHookHost(env)) {
  if (host.gitWiring !== "env_file") return void 0;
  return env.CLAUDE_ENV_FILE || void 0;
}
function isHostShellTool(toolName, toolArgs, host = currentHookHost()) {
  if (host.framework === "claude_code") return isClaudeCodeShellTool(toolName);
  return toolArgs.length > 0;
}

// src/lib/config-store.ts
function spellguardRootDir2() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg ? join3(xdg, "spellguard") : join3(homedir2(), ".config", "spellguard");
}
function legacyConfigDir() {
  return spellguardRootDir2();
}
function defaultConfigDir() {
  return join3(spellguardRootDir2(), currentHookHost().pathSlug);
}
function defaultConfigPath() {
  return join3(defaultConfigDir(), "config.json");
}
function readPrivateConfigFile(path) {
  const flags = fsConstants.O_RDONLY | (platform() === "win32" ? 0 : fsConstants.O_NOFOLLOW);
  const fd = openSync(path, flags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("protected config path is not a file");
    if (platform() !== "win32" && (stat.mode & 63) !== 0) {
      throw new Error("protected config file permissions are too broad");
    }
    return readFileSync2(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
function gitTokensPath(dir = defaultConfigDir()) {
  return join3(dir, "git-tokens");
}
function servedTokens(config) {
  const served = /* @__PURE__ */ new Set();
  if (config.revoked) return served;
  const entries = Object.values(config.githubCredentials ?? {});
  for (const entry of entries) {
    if (!entry.revoked && entry.scopedToken) served.add(entry.scopedToken);
  }
  if (config.scopedToken && (entries.length === 0 || served.has(config.scopedToken))) {
    served.add(config.scopedToken);
  }
  return served;
}
function keepTokens(config, keep) {
  const kept = {};
  for (const [key, value] of Object.entries(config)) {
    if (key === "scopedToken") {
      const token = value;
      if (token !== void 0 && (!token || keep.has(token))) {
        kept[key] = token;
      }
    } else if (key === "githubCredentials" && value) {
      kept[key] = Object.fromEntries(
        Object.entries(
          value
        ).map(([org, entry]) => {
          if (!entry.scopedToken || keep.has(entry.scopedToken)) {
            return [org, entry];
          }
          const { scopedToken: _dropped, ...withoutToken } = entry;
          return [org, withoutToken];
        })
      );
    } else {
      kept[key] = value;
    }
  }
  return kept;
}
function writeConfigSnapshot(path, next) {
  const bak = `${path}.bak`;
  let previous;
  try {
    previous = JSON.parse(readFileSync2(path, "utf-8"));
  } catch {
    previous = void 0;
  }
  if (previous === null || typeof previous !== "object") {
    if (next.revoked) {
      rmSync(bak, { force: true });
      return;
    }
    copyFileSync(path, bak);
  } else {
    const snapshot = keepTokens(
      previous,
      servedTokens(next)
    );
    writeFileSync(bak, JSON.stringify(snapshot, null, 2), {
      encoding: "utf-8",
      mode: 384
    });
  }
  if (platform() !== "win32") chmodSync(bak, 384);
}
function writeGitTokensFile(config, dir = defaultConfigDir()) {
  const path = gitTokensPath(dir);
  const lines = [];
  let wildcardToken;
  let usableCount = 0;
  let keyedTotal = 0;
  const keyed = config.revoked ? void 0 : config.githubCredentials;
  if (keyed && Object.keys(keyed).length > 0) {
    keyedTotal = Object.keys(keyed).length;
    for (const [org, entry] of Object.entries(keyed)) {
      if (entry.revoked) continue;
      if (!entry.scopedToken) continue;
      lines.push(`${org}	${entry.scopedToken}`);
      usableCount++;
      if (wildcardToken === void 0) wildcardToken = entry.scopedToken;
    }
  } else if (!config.revoked && config.scopedToken) {
    wildcardToken = config.scopedToken;
    usableCount = 1;
  }
  if (wildcardToken !== void 0 && usableCount === 1 && keyedTotal <= 1) {
    lines.push(`*	${wildcardToken}`);
  }
  mkdirSync(dirname3(path), { recursive: true, mode: 448 });
  const content = lines.length === 0 ? "" : `${lines.join("\n")}
`;
  const tmpPath = `${path}.tmp`;
  if (platform() !== "win32") {
    const fd = openSync(tmpPath, "w", 384);
    try {
      writeSync(fd, content, 0, "utf-8");
    } finally {
      closeSync(fd);
    }
  } else {
    writeFileSync(tmpPath, content, "utf-8");
  }
  renameSync(tmpPath, path);
  const resetMarker = join3(
    dirname3(path),
    "github-grants",
    "current",
    ".reset-tombstone"
  );
  if (!config.revoked && config.scopedToken && existsSync(resetMarker)) {
    rmSync(join3(dirname3(path), "github-grants"), {
      recursive: true,
      force: true
    });
  }
}
function healConfigMode(path, mode) {
  if (mode === 384) return "ok";
  const uid = process.getuid?.();
  let ownerUid;
  try {
    ownerUid = statSync2(path).uid;
  } catch {
    return "unhealable";
  }
  if (uid === void 0 || ownerUid !== uid) return "unhealable";
  try {
    chmodSync(path, 384);
  } catch {
    return "unhealable";
  }
  try {
    if ((statSync2(path).mode & 511) !== 384) return "unhealable";
  } catch {
    return "unhealable";
  }
  return "healed";
}
function mistypedGithubField(parsed) {
  if (parsed.scopedToken !== void 0 && typeof parsed.scopedToken !== "string")
    return "scopedToken";
  if (parsed.scopedTokenId !== void 0 && typeof parsed.scopedTokenId !== "string")
    return "scopedTokenId";
  if (parsed.expiresAt !== void 0 && typeof parsed.expiresAt !== "string")
    return "expiresAt";
  if (parsed.revokedMessage !== void 0 && typeof parsed.revokedMessage !== "string")
    return "revokedMessage";
  if (parsed.githubReissue !== void 0 && (parsed.githubReissue === null || typeof parsed.githubReissue !== "object" || parsed.githubReissue.pending !== true))
    return "githubReissue";
  return null;
}
function readConfig(path = defaultConfigPath()) {
  if (!existsSync(path)) return { config: null, reason: "missing" };
  let permissionsHealed = false;
  if (platform() !== "win32") {
    let mode;
    try {
      mode = statSync2(path).mode & 511;
    } catch {
      return { config: null, reason: "missing" };
    }
    const healed = healConfigMode(path, mode);
    if (healed === "unhealable") {
      return {
        config: null,
        reason: "wrong_permissions",
        foundMode: mode.toString(8).padStart(4, "0")
      };
    }
    permissionsHealed = healed === "healed";
  }
  let raw;
  try {
    raw = readFileSync2(path, "utf-8");
  } catch {
    return { config: null, reason: "missing" };
  }
  if (raw.trim() === "") {
    return { config: null, reason: "missing" };
  }
  try {
    const parsed = JSON.parse(raw);
    for (const field of [
      "agentSecret",
      "agentId",
      "spellguardBaseUrl"
    ]) {
      if (typeof parsed[field] !== "string") {
        return { config: null, reason: "malformed", malformedField: field };
      }
    }
    const mistyped = mistypedGithubField(parsed);
    if (mistyped) {
      return { config: null, reason: "malformed", malformedField: mistyped };
    }
    if (parsed.knownCredentials !== void 0) {
      if (!Array.isArray(parsed.knownCredentials) || !parsed.knownCredentials.every(
        (k) => k != null && typeof k.provider === "string" && typeof k.scoped_token_id === "string"
      )) {
        return {
          config: null,
          reason: "malformed",
          malformedField: "knownCredentials"
        };
      }
    }
    if (parsed.githubCredentials !== void 0) {
      const map = parsed.githubCredentials;
      if (map == null || typeof map !== "object" || Array.isArray(map) || !Object.values(map).every(
        (e) => e != null && typeof e === "object" && typeof e.scopedTokenId === "string" && typeof e.expiresAt === "string" && (e.scopedToken === void 0 || typeof e.scopedToken === "string")
      )) {
        return { config: null, reason: "malformed" };
      }
    }
    return permissionsHealed ? { config: parsed, permissionsHealed: true } : { config: parsed };
  } catch {
    return { config: null, reason: "malformed", malformedField: "json" };
  }
}
function writeConfig(config, path = defaultConfigPath(), testHooks = {}) {
  mkdirSync(dirname3(path), { recursive: true, mode: 448 });
  const persisted = keepTokens(config, servedTokens(config));
  const content = JSON.stringify(persisted, null, 2);
  if (existsSync(path)) {
    try {
      writeConfigSnapshot(path, persisted);
    } catch {
    }
  }
  const tmpPath = `${path}.tmp`;
  if (platform() !== "win32") {
    const fd = openSync(tmpPath, "w", 384);
    try {
      writeSync(fd, content, 0, "utf-8");
    } finally {
      closeSync(fd);
    }
  } else {
    writeFileSync(tmpPath, content, "utf-8");
  }
  writeGitTokensFile(persisted, dirname3(path));
  testHooks.beforeConfigCommit?.();
  renameSync(tmpPath, path);
}
function markConfigRevoked(path = defaultConfigPath(), testHooks = {}) {
  const result = readConfig(path);
  if (result.config) {
    invalidateActiveGithubGrantGeneration(
      dirname3(path),
      testHooks,
      result.config.agentId
    );
    testHooks.afterV5Invalidation?.();
    writeConfig({ ...result.config, revoked: true }, path);
  }
}
function syncPath(path) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function requireRealDirectory(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`unsafe GitHub generation directory: ${path}`);
  }
}
function removeSiblingGenerations(generations, activeName) {
  requireRealDirectory(generations);
  for (const entry of readdirSync(generations, { withFileTypes: true })) {
    if (entry.name === activeName) continue;
    const candidate = join3(generations, entry.name);
    if (dirname3(candidate) !== generations) {
      throw new Error("unsafe GitHub generation cleanup target");
    }
    const stat = lstatSync(candidate);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      rmSync(candidate, { recursive: true });
    } else {
      rmSync(candidate);
    }
  }
  syncPath(generations);
}
function invalidateActiveGithubGrantGeneration(configDir, testHooks = {}, configuredAgentId) {
  const root = join3(configDir, "github-grants");
  const generations = join3(root, "generations");
  const deliveryId = randomUUID();
  const generationName = `0-${deliveryId}`;
  const generation = join3(generations, generationName);
  mkdirSync(root, { recursive: true, mode: 448 });
  requireRealDirectory(root);
  if (!existsSync(generations)) mkdirSync(generations, { mode: 448 });
  requireRealDirectory(generations);
  mkdirSync(generation, { mode: 448 });
  mkdirSync(join3(generation, "tokens"), { mode: 448 });
  let agentId = configuredAgentId;
  if (!agentId) {
    try {
      const active = JSON.parse(
        readPrivateConfigFile(join3(root, "current", "state.json"))
      );
      if (typeof active.agentId === "string") agentId = active.agentId;
      else if (typeof active.grants?.[0]?.agent_id === "string")
        agentId = active.grants[0].agent_id;
    } catch {
    }
  }
  writeFileSync(
    join3(generation, "state.json"),
    JSON.stringify({
      protocolVersion: 5,
      ...agentId ? { agentId } : {},
      deliveryId,
      grantSetRevision: "0",
      grants: []
    }),
    { mode: 384 }
  );
  writeFileSync(join3(generation, "manifest.tsv"), "\n", { mode: 384 });
  writeFileSync(join3(generation, ".reset-tombstone"), "", { mode: 384 });
  syncPath(join3(generation, "state.json"));
  syncPath(join3(generation, "manifest.tsv"));
  syncPath(join3(generation, ".reset-tombstone"));
  syncPath(join3(generation, "tokens"));
  syncPath(generation);
  syncPath(generations);
  testHooks.beforeV5Activation?.();
  const pendingCurrent = join3(root, `.current.${randomUUID()}.tmp`);
  symlinkSync(join3("generations", generationName), pendingCurrent);
  renameSync(pendingCurrent, join3(root, "current"));
  syncPath(root);
  testHooks.afterV5Activation?.();
  testHooks.beforeV5Cleanup?.();
  removeSiblingGenerations(generations, generationName);
}

// src/lib/daemon-spawn.ts
import { execFileSync as execFileSync3, spawn } from "node:child_process";
import {
  chmodSync as chmodSync2,
  existsSync as existsSync2,
  mkdirSync as mkdirSync2,
  readFileSync as readFileSync3,
  realpathSync,
  renameSync as renameSync2,
  unlinkSync,
  writeFileSync as writeFileSync2
} from "node:fs";
import { dirname as dirname4, join as join4, resolve as resolve2, sep as sep2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function daemonScriptPath() {
  const here = dirname4(fileURLToPath2(import.meta.url));
  const devPath = join4(
    here,
    "..",
    "..",
    "bin",
    "spellguard-credential-daemon.ts"
  );
  const builtPath = join4(here, "spellguard-credential-daemon.mjs");
  const runningFromDist = here.endsWith(`${sep2}dist${sep2}bin`) || here.endsWith("/dist/bin");
  if (runningFromDist && existsSync2(builtPath)) return builtPath;
  if (existsSync2(devPath)) return devPath;
  return builtPath;
}
function readDaemonPid(pidPath) {
  if (!existsSync2(pidPath)) return null;
  try {
    const raw = readFileSync3(pidPath, "utf-8").trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isFinite(pid) ? pid : null;
  } catch {
    return null;
  }
}
function isDaemonAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function ensureCredentialDaemonRunning(args) {
  const { config, cwd } = args;
  if (!config.agentSecret || !config.agentId) {
    return { daemon: "skipped", reason: "missing_credentials" };
  }
  const configDir = args.configDir ?? defaultConfigDir();
  const pidDir = join4(configDir, "agents");
  const pidPath = join4(pidDir, `${config.agentId}.pid`);
  const existingPid = readDaemonPid(pidPath);
  if (existingPid !== null && isDaemonAlive(existingPid)) {
    return { daemon: "already-running", pid: existingPid };
  }
  const scriptPath = daemonScriptPath();
  const spawnFn = args.spawnDaemon ?? defaultSpawnDaemon;
  spawnFn(process.execPath, [scriptPath, config.agentId, "--cwd", cwd], {
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      // Forward CLAUDE_ENV_FILE only when the caller has one (hook context).
      // The daemon logs + skips env-file updates when it is absent.
      ...args.envFilePath ? { CLAUDE_ENV_FILE: args.envFilePath } : {}
    }
  });
  return { daemon: "spawned" };
}
function defaultSpawnDaemon(execPath, args, opts) {
  const child = spawn(execPath, args, opts);
  child.unref();
}

// src/lib/env-file-writer.ts
import {
  appendFileSync,
  chmodSync as chmodSync3,
  copyFileSync as copyFileSync2,
  existsSync as existsSync3,
  mkdirSync as mkdirSync3,
  writeFileSync as writeFileSync3
} from "node:fs";
import { dirname as dirname5, join as join5, resolve as resolve3 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var HERE = dirname5(fileURLToPath3(import.meta.url));
function bundledHelperPath() {
  return resolve3(HERE, "..", "..", "bin", "spellguard-git-helper");
}
function ensureStableHelper(configDir) {
  const bundled = bundledHelperPath();
  try {
    const dest = join5(configDir, "bin", "spellguard-git-helper");
    mkdirSync3(dirname5(dest), { recursive: true });
    copyFileSync2(bundled, dest);
    chmodSync3(dest, 493);
    return dest;
  } catch {
    return bundled;
  }
}
function bashQuote(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}
function writeGitConfigEnv(spec) {
  if (!spec.envFilePath) return;
  const lines = gitConfigEnvLines(spec);
  if (existsSync3(spec.envFilePath)) {
    appendFileSync(spec.envFilePath, `
${lines.join("\n")}
`, "utf-8");
  } else {
    writeFileSync3(spec.envFilePath, `${lines.join("\n")}
`, "utf-8");
  }
}
function gitConfigEnvLines(spec) {
  const helper = spec.helperPath ?? bundledHelperPath();
  const hasAuthor = typeof spec.gitAuthorName === "string" && spec.gitAuthorName.length > 0 && typeof spec.gitAuthorEmail === "string" && spec.gitAuthorEmail.length > 0;
  const sshRewrite = spec.sshRewrite ?? isSshRewriteEnabled();
  const extraHosts = spec.extraHosts ?? [];
  const lines = [
    "export GIT_CONFIG_KEY_0=credential.helper",
    "export GIT_CONFIG_VALUE_0=''",
    // disables every inherited helper
    "export GIT_CONFIG_KEY_1=credential.https://github.com.helper",
    "export GIT_CONFIG_VALUE_1=''",
    // disables gh / other URL-specific helpers
    "export GIT_CONFIG_KEY_2=credential.https://github.com.helper",
    `export GIT_CONFIG_VALUE_2=${bashQuote(helper)}`,
    "export GIT_CONFIG_KEY_3=credential.https://gist.github.com.helper",
    "export GIT_CONFIG_VALUE_3=''",
    "export GIT_CONFIG_KEY_4=credential.https://gist.github.com.helper",
    `export GIT_CONFIG_VALUE_4=${bashQuote(helper)}`,
    "export GIT_CONFIG_KEY_5=credential.https://github.com.useHttpPath",
    "export GIT_CONFIG_VALUE_5=true"
  ];
  let idx = 6;
  for (const entry of extraHostHelperEntries(extraHosts, helper)) {
    lines.push(
      `export GIT_CONFIG_KEY_${idx}=${entry.key}`,
      `export GIT_CONFIG_VALUE_${idx}=${bashQuote(entry.value)}`
    );
    idx++;
  }
  if (sshRewrite) {
    for (const rule of sshRewriteEntries(spec.sshRewriteRepo, extraHosts)) {
      lines.push(
        `export GIT_CONFIG_KEY_${idx}=${rule.key}`,
        `export GIT_CONFIG_VALUE_${idx}=${bashQuote(rule.value)}`
      );
      idx++;
    }
  }
  if (hasAuthor) {
    lines.push(
      `export GIT_CONFIG_KEY_${idx}=user.name`,
      `export GIT_CONFIG_VALUE_${idx}=${bashQuote(spec.gitAuthorName)}`
    );
    idx++;
    lines.push(
      `export GIT_CONFIG_KEY_${idx}=user.email`,
      `export GIT_CONFIG_VALUE_${idx}=${bashQuote(spec.gitAuthorEmail)}`
    );
    idx++;
  }
  lines.unshift(`export GIT_CONFIG_COUNT=${idx}`);
  if (spec.ghConfigDir) {
    lines.push(`export GH_CONFIG_DIR=${bashQuote(spec.ghConfigDir)}`);
  }
  return lines;
}
function clearGitConfigEnv(envFilePath) {
  if (!envFilePath) return;
  writeFileSync3(envFilePath, "export GIT_CONFIG_COUNT=0\n", "utf-8");
}

// src/lib/gh-config-dir.ts
import { join as join6 } from "node:path";
function ghConfigDirPath(configDir, agentId) {
  return join6(configDir, "gh", agentId);
}

// src/lib/github-grant-generation.ts
import {
  accessSync,
  closeSync as closeSync2,
  constants as fsConstants2,
  fstatSync as fstatSync2,
  lstatSync as lstatSync2,
  openSync as openSync2,
  readFileSync as readFileSync4,
  readSync,
  readlinkSync,
  rmSync as rmSync2,
  statSync as statSync3
} from "node:fs";
import { basename, dirname as dirname6, join as join7 } from "node:path";
function manifestGrantHosts(manifest) {
  const hosts = /* @__PURE__ */ new Set();
  for (const line of manifest.split("\n")) {
    if (line === "") continue;
    const fields = line.split("	");
    if (fields.length === 5) {
      hosts.add("github.com");
    } else if (fields.length === 7 && fields[0] === gitRoutingKey(fields[5], fields[6]) && isGrantHost(fields[5]) && fields[5] !== "gist.github.com") {
      hosts.add(fields[5]);
    }
  }
  return hosts;
}
function wiringExtraHosts(configDir) {
  for (const dir of [configDir, dirname6(configDir)]) {
    const current = join7(dir, "github-grants", "current");
    try {
      lstatSync2(current);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      return [];
    }
    let manifest;
    try {
      manifest = readFileSync4(join7(current, "manifest.tsv"), "utf8");
    } catch {
      return [];
    }
    return [...manifestGrantHosts(manifest)].filter((host) => host !== "github.com").sort();
  }
  return [];
}

// src/lib/migrate-legacy-config.ts
import {
  copyFileSync as copyFileSync3,
  existsSync as existsSync4,
  mkdirSync as mkdirSync4,
  renameSync as renameSync3,
  rmSync as rmSync3,
  writeFileSync as writeFileSync4
} from "node:fs";
import { join as join9 } from "node:path";

// src/lib/stop-daemons.ts
import { readFileSync as readFileSync5, readdirSync as readdirSync2, unlinkSync as unlinkSync2 } from "node:fs";
import { join as join8 } from "node:path";
function stopLocalDaemons(opts) {
  const dir = join8(opts?.configDir ?? defaultConfigDir(), "agents");
  const kill = opts?.killImpl ?? process.kill.bind(process);
  let entries;
  try {
    entries = readdirSync2(dir).filter((f) => f.endsWith(".pid"));
  } catch {
    return [];
  }
  const stopped = [];
  for (const f of entries) {
    const p = join8(dir, f);
    let pid;
    try {
      pid = Number.parseInt(readFileSync5(p, "utf8").trim(), 10);
    } catch {
      continue;
    }
    if (!Number.isInteger(pid) || pid <= 0) continue;
    try {
      kill(pid, "SIGTERM");
      stopped.push(pid);
    } catch {
    }
    try {
      unlinkSync2(p);
    } catch {
    }
  }
  return stopped;
}

// src/lib/migrate-legacy-config.ts
function moveFile(src, dst) {
  if (!existsSync4(src)) return false;
  try {
    renameSync3(src, dst);
    return true;
  } catch {
    try {
      copyFileSync3(src, dst);
      rmSync3(src, { force: true });
      return true;
    } catch {
      return false;
    }
  }
}
function migrateLegacyConfig(opts = {}) {
  const legacyDir = opts.legacyDir ?? legacyConfigDir();
  const frameworkDir = opts.frameworkDir ?? defaultConfigDir();
  const marker = join9(legacyDir, ".migrated");
  if (existsSync4(marker))
    return { migrated: false, reason: "already-migrated" };
  const legacyConfig = join9(legacyDir, "config.json");
  if (!existsSync4(legacyConfig)) {
    return { migrated: false, reason: "no-legacy-config" };
  }
  const frameworkConfig = join9(frameworkDir, "config.json");
  if (existsSync4(frameworkConfig)) {
    return { migrated: false, reason: "framework-already-configured" };
  }
  const stop = opts.stopLegacyDaemons ?? ((dir) => stopLocalDaemons({ configDir: dir }));
  try {
    stop(legacyDir);
  } catch {
  }
  mkdirSync4(frameworkDir, { recursive: true, mode: 448 });
  if (!moveFile(legacyConfig, frameworkConfig)) {
    return { migrated: false, reason: "move-failed" };
  }
  moveFile(join9(legacyDir, "git-tokens"), join9(frameworkDir, "git-tokens"));
  const legacyAgents = join9(legacyDir, "agents");
  if (existsSync4(legacyAgents)) {
    try {
      renameSync3(legacyAgents, join9(frameworkDir, "agents"));
    } catch {
    }
  }
  writeFileSync4(
    marker,
    "spellguard: legacy single-slot config migrated into a per-framework dir\n",
    { mode: 384 }
  );
  return { migrated: true, reason: "migrated" };
}

// src/lib/plugin-sync.ts
import { readFileSync as readFileSync7 } from "node:fs";
import { dirname as dirname7, resolve as resolve5 } from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";

// src/lib/mcp-inventory.ts
import { readFileSync as readFileSync6, statSync as statSync4 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join10, resolve as resolve4 } from "node:path";

// ../coding-agent-core/src/lib/mcp-server-summary.ts
var MAX_REPORTED_MCP_SERVERS = 100;
var GUARD_PACKAGE = /^@spellguard\/mcp-guard(@[\w.^~<>=*-]+)?$/;
var GUARD_BINARIES = /* @__PURE__ */ new Set(["mcp-guard", "spellguard-mcp-guard"]);
var COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
var NPM_PACKAGE = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@[A-Za-z0-9._^~<>=*-]+)?$/;
var PY_PACKAGE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?(@[A-Za-z0-9.+!_-]+|[=<>!~]=?[A-Za-z0-9.*+!_-]+)?$/;
var IMAGE = /^[a-z0-9]+([._-][a-z0-9]+)*(:[0-9]+)?(\/[a-z0-9]+([._-][a-z0-9]+)*)*(:[A-Za-z0-9._-]{1,128})?(@sha256:[a-f0-9]{64})?$/;
var HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
var DOCKER_BOOLEAN_FLAGS = /* @__PURE__ */ new Set([
  "-i",
  "-t",
  "-it",
  "-ti",
  "-d",
  "--rm",
  "--init",
  "--interactive",
  "--tty",
  "--detach",
  "--privileged",
  "--read-only"
]);
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function looksLikeKey(value) {
  return (value.match(/[A-Za-z0-9]{24,}/g) ?? []).some(
    (run) => /[0-9]/.test(run) && /[A-Za-z]/.test(run)
  );
}
function baseCommand(command) {
  const base = (command.split(/[\\/]/).pop() ?? "").replace(
    /\.(exe|cmd|bat)$/i,
    ""
  );
  return COMMAND_NAME.test(base) ? base : void 0;
}
function stringArgs(value) {
  return Array.isArray(value) ? value.filter((arg) => typeof arg === "string") : [];
}
function firstPositional(args, valueFlags) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") return args[i + 1];
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && valueFlags.has(arg)) i += 1;
      continue;
    }
    return arg;
  }
  return void 0;
}
function dockerImage(args) {
  const run = args.indexOf("run");
  if (run < 0) return void 0;
  for (let i = run + 1; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("-")) return arg;
    if (!arg.includes("=") && !DOCKER_BOOLEAN_FLAGS.has(arg)) i += 1;
  }
  return void 0;
}
function validPackage(candidate, kind) {
  if (!candidate || candidate.length > 200 || looksLikeKey(candidate)) {
    return void 0;
  }
  const pattern = kind === "npm" ? NPM_PACKAGE : kind === "py" ? PY_PACKAGE : IMAGE;
  return pattern.test(candidate) ? candidate : void 0;
}
function packageOf(command, args) {
  switch (command) {
    case "npx":
    case "bunx":
    case "pnpx":
      return validPackage(
        firstPositional(args, /* @__PURE__ */ new Set(["-p", "--package", "-c", "--call"])),
        "npm"
      );
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun":
      return ["exec", "dlx", "x"].includes(args[0] ?? "") ? validPackage(
        firstPositional(args.slice(1), /* @__PURE__ */ new Set(["-p", "--package"])),
        "npm"
      ) : void 0;
    case "uvx":
      return validPackage(
        firstPositional(args, /* @__PURE__ */ new Set(["--from", "--with", "--python", "-p"])),
        "py"
      );
    case "uv":
    case "pipx":
      return args[0] === "run" || command === "uv" && args[0] === "tool" ? validPackage(
        firstPositional(
          args.slice(command === "uv" && args[0] === "tool" ? 2 : 1),
          /* @__PURE__ */ new Set(["--from", "--with", "--python", "-p", "--spec"])
        ),
        "py"
      ) : void 0;
    case "docker":
    case "podman":
      return validPackage(dockerImage(args), "image");
    default:
      return void 0;
  }
}
function urlParts(value) {
  if (typeof value !== "string") return void 0;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return void 0;
    const host = url.hostname.toLowerCase();
    return HOSTNAME.test(host) && host.length <= 253 ? { host, path: url.pathname } : void 0;
  } catch {
    return void 0;
  }
}
function isHostedGuard(parts) {
  return (parts.host === "spellguard.ai" || parts.host.endsWith(".spellguard.ai")) && parts.path.startsWith("/mcp-guard");
}
function remoteTransport(type) {
  return type === "sse" ? "sse" : "http";
}
function summarizeMcpServer(name, scope, entry) {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > 128 || !isRecord(entry)) {
    return null;
  }
  const type = entry.type ?? entry.transport;
  if (typeof entry.command === "string" && entry.command.length > 0) {
    const command = baseCommand(entry.command);
    const args = stringArgs(entry.args);
    const wrapper = args.findIndex((arg) => GUARD_PACKAGE.test(arg));
    const guarded = wrapper >= 0 || command !== void 0 && GUARD_BINARIES.has(command);
    if (!guarded) {
      const pkg2 = command ? packageOf(command, args) : void 0;
      return {
        name: trimmed,
        scope,
        transport: "stdio",
        ...command ? { command } : {},
        ...pkg2 ? { package: pkg2 } : {},
        guarded: false
      };
    }
    const rest = args.slice(wrapper + 1);
    const upstreamFlag = rest.indexOf("--upstream");
    const upstream = upstreamFlag >= 0 ? urlParts(rest[upstreamFlag + 1]) : void 0;
    if (upstream) {
      return {
        name: trimmed,
        scope,
        transport: "stdio",
        ...command ? { command } : {},
        host: upstream.host,
        guarded: true
      };
    }
    const separator = rest.indexOf("--");
    const wrapped = separator >= 0 ? rest.slice(separator + 1) : [];
    const wrappedCommand = wrapped[0] ? baseCommand(wrapped[0]) : void 0;
    const pkg = wrappedCommand ? packageOf(wrappedCommand, wrapped.slice(1)) : void 0;
    return {
      name: trimmed,
      scope,
      transport: "stdio",
      ...wrappedCommand ? { command: wrappedCommand } : command ? { command } : {},
      ...pkg ? { package: pkg } : {},
      guarded: true
    };
  }
  const remote = urlParts(entry.url);
  if (remote) {
    return {
      name: trimmed,
      scope,
      transport: remoteTransport(type),
      host: remote.host,
      guarded: isHostedGuard(remote)
    };
  }
  return null;
}
function boundMcpServers(servers) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const server of servers) {
    const key = `${server.scope}\0${server.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(server);
    if (out.length >= MAX_REPORTED_MCP_SERVERS) break;
  }
  return out;
}

// src/lib/mcp-inventory.ts
var MAX_CONFIG_BYTES = 32 * 1024 * 1024;
var MANAGED_MCP_PATHS = {
  darwin: "/Library/Application Support/ClaudeCode/managed-mcp.json",
  linux: "/etc/claude-code/managed-mcp.json",
  win32: "C:\\ProgramData\\ClaudeCode\\managed-mcp.json"
};
function readJson(path) {
  try {
    if (statSync4(path).size > MAX_CONFIG_BYTES) return void 0;
    return JSON.parse(readFileSync6(path, "utf8"));
  } catch {
    return void 0;
  }
}
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function serversIn(table, scope) {
  if (!isRecord2(table)) return [];
  return Object.entries(table).map(([name, entry]) => summarizeMcpServer(name, scope, entry)).filter((server) => server !== null);
}
function defaultUserConfigPath() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? join10(dir, ".claude.json") : join10(homedir3(), ".claude.json");
}
function collectMcpServers(options = {}) {
  try {
    const cwd = resolve4(options.cwd ?? process.cwd());
    const user = readJson(options.userConfigPath ?? defaultUserConfigPath());
    const projects = isRecord2(user) ? user.projects : void 0;
    const local = isRecord2(projects) ? projects[cwd] : void 0;
    const project = readJson(join10(cwd, ".mcp.json"));
    const managedPath = options.managedConfigPath === void 0 ? MANAGED_MCP_PATHS[process.platform] : options.managedConfigPath;
    const managed = managedPath ? readJson(managedPath) : void 0;
    return boundMcpServers([
      ...serversIn(
        isRecord2(managed) ? managed.mcpServers : void 0,
        "managed"
      ),
      ...serversIn(isRecord2(local) ? local.mcpServers : void 0, "local"),
      ...serversIn(
        isRecord2(project) ? project.mcpServers : void 0,
        "project"
      ),
      ...serversIn(isRecord2(user) ? user.mcpServers : void 0, "user")
    ]);
  } catch {
    return void 0;
  }
}

// src/lib/sync-framework.ts
function syncFramework() {
  return currentHookHost().framework;
}

// src/lib/plugin-sync.ts
var PLUGIN_MANIFEST = ".claude-plugin/plugin.json";
var TIMEOUT_MS = 5e3;
function readPluginVersion() {
  try {
    const here = dirname7(fileURLToPath4(import.meta.url));
    const manifest = JSON.parse(
      readFileSync7(resolve5(here, "..", "..", PLUGIN_MANIFEST), "utf8")
    );
    return typeof manifest.version === "string" ? manifest.version : "unknown";
  } catch {
    return "unknown";
  }
}
async function syncFrameworkIdentity(options) {
  const base = options.managementUrl.replace(/\/v1\/?$/, "").replace(/\/$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const api = createManagementClient({
      baseUrl: base,
      agentId: options.agentId,
      agentSecret: options.agentSecret,
      // The plugin-sync route is authed with Authorization: Bearer
      // (requireAgentBearer), not the X-Spellguard-Agent-* headers.
      auth: "bearer",
      fetchImpl: (input, init) => (options.fetchImpl ?? fetch)(input, {
        ...init,
        signal: controller.signal
      })
    });
    const { error, response } = await api.POST("/agents/{id}/plugin-sync", {
      params: { path: { id: options.agentId } },
      body: {
        framework: syncFramework(),
        pluginVersion: readPluginVersion(),
        mcpServers: "mcpServers" in options ? options.mcpServers : collectMcpServers()
      }
    });
    if (error) {
      console.error(
        JSON.stringify({
          event: "plugin_sync.failed",
          status: response.status,
          agentId: options.agentId
        })
      );
      return;
    }
    console.error(
      JSON.stringify({
        event: "plugin_sync.ok",
        agentId: options.agentId
      })
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "plugin_sync.failed",
        error: err.message,
        agentId: options.agentId
      })
    );
  } finally {
    clearTimeout(timer);
  }
}

// src/lib/session-env-identity-heal.ts
import { readFileSync as readFileSync8, readdirSync as readdirSync3, writeFileSync as writeFileSync5 } from "node:fs";
import { dirname as dirname8, join as join11 } from "node:path";
function bashQuote2(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}
function healOneCapture(file, name, email) {
  let content;
  try {
    content = readFileSync8(file, "utf-8");
  } catch {
    return;
  }
  if (!/^export GIT_CONFIG_KEY_\d+=user\.name$/m.test(content)) return;
  const healed = content.replace(
    /^(export GIT_CONFIG_KEY_(\d+)=user\.name\nexport GIT_CONFIG_VALUE_\2=).*$/gm,
    (_m, prefix) => `${prefix}${bashQuote2(name)}`
  ).replace(
    /^(export GIT_CONFIG_KEY_(\d+)=user\.email\nexport GIT_CONFIG_VALUE_\2=).*$/gm,
    (_m, prefix) => `${prefix}${bashQuote2(email)}`
  );
  if (healed === content) return;
  try {
    writeFileSync5(file, healed, "utf-8");
  } catch {
  }
}
function healSessionEnvIdentity(envFilePath, gitAuthorName, gitAuthorEmail) {
  if (!envFilePath || !gitAuthorName || !gitAuthorEmail) return;
  try {
    const dir = dirname8(envFilePath);
    for (const entry of readdirSync3(dir)) {
      if (/^sessionstart-hook-.*\.sh$/.test(entry)) {
        healOneCapture(join11(dir, entry), gitAuthorName, gitAuthorEmail);
      }
    }
  } catch {
  }
}

// src/hooks/session-start.ts
async function runSessionStart(deps = {}) {
  const platformInfo = deps.platformInfo ?? {
    platform: process.platform,
    release: (await import("node:os")).release()
  };
  const platformOk = isPlatformSupported(platformInfo);
  if (!platformOk.ok) {
    renderMessage({
      level: "error",
      message: platformOk.message ?? "Spellguard: unsupported platform."
    });
    return { ok: false, reason: "platform_unsupported" };
  }
  const gitVersion = deps.gitVersion === void 0 ? detectGitVersion() : deps.gitVersion;
  if (!gitVersion) {
    renderMessage({
      level: "error",
      message: "Spellguard: git is not installed or not on PATH."
    });
    return { ok: false, reason: "git_missing" };
  }
  if (!isGitVersionSupported(gitVersion)) {
    renderMessage({
      level: "error",
      message: `Spellguard requires git 2.31 or later (current: ${gitVersion.major}.${gitVersion.minor}.${gitVersion.patch}).`
    });
    return { ok: false, reason: "git_version_too_old" };
  }
  if (!deps.readConfigImpl && currentHookHost().framework === "claude_code") {
    migrateLegacyConfig();
  }
  const readResult = (deps.readConfigImpl ?? readConfig)();
  if (!readResult.config) {
    if (readResult.reason === "malformed") {
      renderMessage({
        level: "error",
        message: `Spellguard: config file exists but is malformed (failing field: ${readResult.malformedField ?? "unknown"}). A .bak snapshot sits next to ~/.config/spellguard/config.json \u2014 inspect/restore it, or delete the file and re-run \`/spellguard-setup\`.`
      });
      return { ok: false, reason: "malformed" };
    }
    if (readResult.reason === "wrong_permissions") {
      renderMessage({
        level: "error",
        message: `Spellguard: ${defaultConfigPath()} has mode ${readResult.foundMode ?? "other than 0600"} and is owned by another user, so it could not be read or repaired. Your agent identity is intact \u2014 fix the owner/mode (\`chown\` it back to you, then \`chmod 600\`) rather than re-running \`/spellguard-setup\`.`
      });
      return { ok: false, reason: "wrong_permissions" };
    }
    renderMessage({
      level: "info",
      message: "Spellguard not configured \u2014 run `/spellguard-setup` to provision a credential."
    });
    return { ok: false, reason: readResult.reason ?? "missing" };
  }
  if (readResult.permissionsHealed) {
    renderMessage({
      level: "warn",
      message: `Spellguard: ${defaultConfigPath()} had unsafe permissions; Spellguard restored mode 0600 automatically.`
    });
  }
  if (readResult.config.agentId && readResult.config.spellguardBaseUrl && readResult.config.agentSecret) {
    void syncFrameworkIdentity({
      agentId: readResult.config.agentId,
      managementUrl: readResult.config.spellguardBaseUrl,
      agentSecret: readResult.config.agentSecret,
      fetchImpl: deps.fetchImpl
    });
  }
  const cwd = deps.cwd ?? process.cwd();
  const sshDetectFn = deps.sshDetect ?? detectSshRemote;
  const sshResult = sshDetectFn(cwd);
  let sshRewriteRepo;
  if (sshResult.hasSsh) {
    const repoIdentity = repoIdentityFromSshDetection(sshResult);
    const rewriteEnabled = isSshRewriteEnabled();
    const afterRewrite = rewriteEnabled ? (deps.sshDetectAfterRewrite ?? detectSshRemoteAfterRewrite)(
      cwd,
      repoIdentity
    ) : sshResult;
    if (!rewriteEnabled || afterRewrite.hasSsh) {
      const httpsTarget = repoIdentity ? `https://github.com/${repoIdentity.owner}/${repoIdentity.repo}.git` : "https://github.com/<owner>/<repo>.git";
      const why = !rewriteEnabled ? "SSH remote detected" : "SSH remote still resolves to SSH after the automatic HTTPS rewrite (a same-specificity force-SSH rule or an SSH host alias is overriding it)";
      renderMessage({
        level: "error",
        message: `Spellguard requires HTTPS git remotes. ${why} (${sshResult.sshRemoteUrl ?? "unknown"}). Run \`git remote set-url origin ${httpsTarget}\` to switch.`
      });
      return { ok: false, reason: "ssh_remote" };
    }
    sshRewriteRepo = repoIdentity;
    renderMessage({
      level: "info",
      message: `Spellguard: SSH GitHub remote detected (${sshResult.sshRemoteUrl ?? "unknown"}); transparently rewriting it to HTTPS for this session so the Spellguard credential is used. Your stored git remote is unchanged.`
    });
  }
  const managed = (deps.isManagedBox ?? isManagedBox)();
  const envFilePath = deps.claudeEnvFile ?? hostEnvFile();
  if (!managed && !envFilePath && currentHookHost().gitWiring === "env_file") {
    renderMessage({
      level: "error",
      message: "Spellguard: CLAUDE_ENV_FILE environment variable not set; cannot inject git credential helper."
    });
    return { ok: false, reason: "no_claude_env_file" };
  }
  const configDir = deps.configDir ?? defaultConfigDir();
  const ghConfigDir = ghConfigDirPath(configDir, readResult.config.agentId);
  const writeEnvFile = () => {
    if (managed) return;
    if (deps.writeEnvFileImpl) {
      deps.writeEnvFileImpl();
    } else if (envFilePath) {
      writeGitConfigEnv({
        envFilePath,
        gitAuthorName: readResult.config?.gitAuthorName,
        gitAuthorEmail: readResult.config?.gitAuthorEmail,
        ghConfigDir,
        helperPath: ensureStableHelper(configDir),
        sshRewriteRepo,
        extraHosts: wiringExtraHosts(configDir)
      });
    }
  };
  writeEnvFile();
  if (readResult.config.revoked) {
    const daemonResult2 = managed ? { daemon: "skipped", reason: "managed_box" } : ensureCredentialDaemonRunning({
      config: readResult.config,
      cwd,
      envFilePath,
      spawnDaemon: deps.spawnDaemon,
      configDir: deps.configDir
    });
    renderMessage({
      level: "error",
      message: readResult.config.revokedMessage ? `Spellguard: ${readResult.config.revokedMessage}` : "Spellguard: this credential has been revoked. Spellguard is waiting for a replacement credential; if git stays blocked, run `spellguard doctor --repair` (non-destructive) before re-running `/spellguard-setup`."
    });
    return { ok: false, reason: "revoked", daemonResult: daemonResult2 };
  }
  if (!readResult.config.scopedTokenId || !readResult.config.scopedToken || !readResult.config.expiresAt || !readResult.config.scopeSummary) {
    const daemonResult2 = managed ? { daemon: "skipped", reason: "managed_box" } : ensureCredentialDaemonRunning({
      config: readResult.config,
      cwd,
      envFilePath,
      spawnDaemon: deps.spawnDaemon,
      configDir: deps.configDir
    });
    renderMessage({
      level: "info",
      message: "Spellguard: agent identity present; GitHub not yet connected. Open your Spellguard dashboard and complete the GitHub App install on this agent \u2014 the credential daemon will pick up the token over the channel and update your local config automatically. Git operations remain unprotected until the credential lands."
    });
    return { ok: true, daemonResult: daemonResult2, reason: "identity_only" };
  }
  const initialConfig = readResult.config;
  const scopedTokenId = initialConfig.scopedTokenId;
  const baseUrl = readResult.config.spellguardBaseUrl;
  const agentId = readResult.config.agentId;
  const agentSecret = readResult.config.agentSecret;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const scopedTokenForProbe = readResult.config.scopedToken;
  const api = createManagementClient({
    baseUrl,
    agentId,
    agentSecret,
    fetchImpl
  });
  let statusResult;
  try {
    statusResult = await api.GET("/credentials/github/status", {
      params: { query: { scoped_token_id: scopedTokenId } },
      headers: scopedTokenForProbe ? { "X-Spellguard-Scoped-Token": scopedTokenForProbe } : void 0
    });
  } catch {
    renderMessage({
      level: "error",
      message: "Spellguard: could not verify your credential with the server (network error). This is usually transient \u2014 check your connection and restart the session. If it persists, run `/spellguard-setup`."
    });
    return { ok: false, reason: "status_failed" };
  }
  const { data, error, response } = statusResult;
  if (error) {
    const httpStatus = response?.status;
    const needsReconnect = isAgentGoneStatus(httpStatus);
    renderMessage({
      level: "error",
      message: needsReconnect ? `Spellguard: your agent is no longer recognized by the server (HTTP ${httpStatus}). This usually means the credential was revoked or the Spellguard environment was reset. Run \`/spellguard-setup\` to reconnect this agent.` : `Spellguard: could not verify your credential with the server (${error.error?.code ?? error.error?.message ?? "unknown error"}). This is usually transient \u2014 check your connection and restart the session. If it persists, run \`/spellguard-setup\`.`
      // openapi-fetch error envelope: { error: { code, message } }
    });
    return { ok: false, reason: "status_failed" };
  }
  const status = data.status;
  if (status === "revoked") {
    (deps.markConfigRevokedImpl ?? markConfigRevoked)();
    renderMessage({
      level: "error",
      message: "Spellguard: this credential has been revoked. Run `/spellguard-setup` to provision a new one."
    });
    return { ok: false, reason: "revoked" };
  }
  if (status === "superseded") {
    renderMessage({
      level: "info",
      message: "Spellguard: your GitHub credential was rotated; fetching the new token over the credential channel."
    });
  }
  let activeConfig = initialConfig;
  if (status === "near_expiry") {
    renderMessage({
      level: "info",
      message: "Spellguard: credential approaching expiry; daemon will refresh in background."
    });
  }
  const daemonResult = managed ? { daemon: "skipped", reason: "managed_box" } : ensureCredentialDaemonRunning({
    config: activeConfig,
    cwd,
    envFilePath,
    spawnDaemon: deps.spawnDaemon,
    configDir: deps.configDir
  });
  if (status === "expired") {
    const pollFn = deps.pollForFreshCredential ?? defaultPollForFreshCredential;
    const fresh = await pollFn(activeConfig.expiresAt, 5e3);
    if (!fresh) {
      renderMessage({
        level: "error",
        message: "Spellguard: credential has expired and the daemon could not obtain a fresh one within 5 s. Check your network connection and try again."
      });
      return { ok: false, reason: "expired_no_refresh", daemonResult };
    }
    activeConfig = fresh;
  }
  if (!managed) {
    if (deps.writeEnvFileImpl) {
      deps.writeEnvFileImpl();
    } else if (envFilePath) {
      writeGitConfigEnv({
        envFilePath,
        gitAuthorName: activeConfig.gitAuthorName,
        gitAuthorEmail: activeConfig.gitAuthorEmail,
        ghConfigDir,
        helperPath: ensureStableHelper(configDir),
        sshRewriteRepo,
        extraHosts: wiringExtraHosts(configDir)
      });
      healSessionEnvIdentity(
        envFilePath,
        activeConfig.gitAuthorName,
        activeConfig.gitAuthorEmail
      );
    }
  }
  const minutesLeft = Math.max(
    0,
    Math.floor(
      (new Date(activeConfig.expiresAt).getTime() - Date.now()) / 6e4
    )
  );
  const scopeText = activeConfig.scopeSummary.mode === "all" ? `scope=${describeGithubCredentialScope(activeConfig.scopeSummary)}` : `repos=${activeConfig.scopeSummary.repos.length}`;
  renderMessage({
    level: "info",
    message: `Spellguard: agent credentials injected \u2014 agent=${activeConfig.agentId}, ${scopeText}, expires in ${minutesLeft} minutes`
  });
  return { ok: true, daemonResult };
}
async function defaultPollForFreshCredential(initialExpiresAt, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const initialTs = new Date(initialExpiresAt).getTime();
  const delay = (ms) => new Promise((resolve7) => setTimeout(resolve7, ms));
  while (Date.now() < deadline) {
    await delay(500);
    const result = readConfig();
    if (result.config?.expiresAt && new Date(result.config.expiresAt).getTime() > initialTs) {
      return result.config;
    }
  }
  return null;
}

// src/hooks/pre-tool-use-observation.ts
import { homedir as homedir5 } from "node:os";
import { join as join17 } from "node:path";

// ../coding-agent-core/src/lib/bash-command-timing.ts
import {
  chmodSync as chmodSync4,
  mkdirSync as mkdirSync5,
  readFileSync as readFileSync9,
  readdirSync as readdirSync4,
  rmSync as rmSync4,
  statSync as statSync5,
  writeFileSync as writeFileSync6
} from "node:fs";
import { join as join12 } from "node:path";
var TIMING_SUBDIR = "bash-timing";
var STALE_MS = 60 * 60 * 1e3;
function safeKey(key) {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 200) || "nokey";
}
function timingDir(rootDir) {
  return join12(rootDir, TIMING_SUBDIR);
}
function markBashCommandStart(input) {
  try {
    const dir = timingDir(input.rootDir);
    mkdirSync5(dir, { recursive: true });
    try {
      chmodSync4(dir, 448);
    } catch {
    }
    writeFileSync6(join12(dir, `${safeKey(input.key)}.txt`), String(input.nowMs), {
      mode: 384
    });
  } catch {
  }
}

// ../coding-agent-core/src/lib/git-command-parser.ts
var WHITESPACE = /\s/;
var SHELL_WRAPPERS = ["sh", "bash", "zsh", "dash", "ksh"];
var SHELL_LONG_VALUE_OPTIONS = /* @__PURE__ */ new Set(["--rcfile", "--init-file"]);
var MAX_NESTED_SHELL_DEPTH = 3;
function shellScriptPayload(words, shellIndex) {
  let commandFlag = false;
  let index = shellIndex + 1;
  while (index < words.length) {
    const word = words[index];
    if (word === "--" || word === "-") {
      index++;
      break;
    }
    const width = shellOptionWidth(word);
    if (width === 0) break;
    if (clusterHasFlag(word, "c")) commandFlag = true;
    index += width;
  }
  const script = commandFlag ? words[index] : void 0;
  return script ?? scriptAfterCommandFlag(words, shellIndex);
}
var SHORT_CLUSTER_RE = /^-[A-Za-z]+$/;
var LINE_TERMINATOR_RE = /[\n\r\u2028\u2029]/;
function clusterHasFlag(word, flag) {
  return SHORT_CLUSTER_RE.test(word) && word.includes(flag, 1);
}
function clusterFlagValue(word, flag, which) {
  if (!word.startsWith("-")) return null;
  let end = 1;
  while (end < word.length && /[A-Za-z]/.test(word[end])) end++;
  const letters = word.slice(1, end);
  const at = which === "last" ? letters.lastIndexOf(flag) : letters.indexOf(flag);
  if (at < 0) return null;
  const value = word.slice(at + 2);
  return LINE_TERMINATOR_RE.test(value) ? null : value;
}
function scriptAfterCommandFlag(words, shellIndex) {
  for (let index = shellIndex + 1; index < words.length; index++) {
    if (!clusterHasFlag(words[index], "c")) continue;
    const next = words[index + 1] === "--" ? index + 2 : index + 1;
    return words[next] ?? null;
  }
  return null;
}
function shellOptionWidth(word) {
  if (SHELL_LONG_VALUE_OPTIONS.has(word)) return 2;
  if (word.startsWith("--")) return 1;
  if (!/^[-+][A-Za-z]+$/.test(word)) return 0;
  return 1 + (word.match(/[oO]/g)?.length ?? 0);
}
function nestedShellPayload(words) {
  for (const shell of SHELL_WRAPPERS) {
    const shellIndex = commandWordIndex(words, shell);
    if (shellIndex >= 0) return shellScriptPayload(words, shellIndex);
  }
  const evalIndex = commandWordIndex(words, "eval");
  if (evalIndex >= 0 && words.length > evalIndex + 1) {
    return words.slice(evalIndex + 1).join(" ");
  }
  return envSplitStringPayload(words) ?? findExecPayload(words) ?? submoduleForeachPayload(words) ?? flockCommandPayload(words);
}
var ENV_RUNNER = /* @__PURE__ */ new Set(["env"]);
function runnerIndex(words, names) {
  let index = skipOpeners(words, 0);
  while (index < words.length) {
    if (names.has(commandName(words[index]) ?? "")) return index;
    const next = skipCommandPrefix(words, index);
    if (next === index || next < 0) return -1;
    index = skipOpeners(words, next);
  }
  return -1;
}
function envSplitStringPayload(words) {
  const envIndex = runnerIndex(words, ENV_RUNNER);
  if (envIndex < 0) return null;
  const envValueOptions = PREFIX_VALUE_OPTIONS.get("env") ?? /* @__PURE__ */ new Set();
  for (let index = envIndex + 1; index < words.length; index++) {
    const word = words[index];
    if (!word.startsWith("-")) return null;
    const clustered = clusterFlagValue(word, "S", "last");
    const long = clustered === null ? /^--split-string(?:=(.*))?$/.exec(word) : null;
    if (clustered !== null || long) {
      const value = clustered ?? long?.[1];
      const rest = words.slice(index + 1);
      return value ? [value, ...rest].join(" ") : rest.join(" ") || null;
    }
    if (takesValue(word, envValueOptions)) index++;
  }
  return null;
}
function findExecPayload(words) {
  const findIndex = commandWordIndex(words, "find");
  if (findIndex < 0) return null;
  const commands = [];
  for (let index = findIndex + 1; index < words.length; index++) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(words[index])) continue;
    const start = index + 1;
    let end = start;
    while (end < words.length && words[end] !== ";" && words[end] !== "+") {
      end++;
    }
    const argv = words.slice(start, end).map((word) => word.replaceAll("{}", "$FIND_PATH"));
    commands.push(argv.map(shellQuote).join(" "));
    index = end;
  }
  return commands.length > 0 ? commands.join("; ") : null;
}
function shellQuote(word) {
  return `'${word.replaceAll("'", "'\\''")}'`;
}
function submoduleForeachPayload(words) {
  const git = parseGitCommand(words);
  if (git?.subcommand !== "submodule" || git.args[0] !== "foreach") {
    return null;
  }
  const rest = git.args.slice(1).filter((arg) => !arg.startsWith("--"));
  if (rest.length === 0) return null;
  return rest.length === 1 ? rest[0] : rest.map(shellQuote).join(" ");
}
var COMMAND_STRING_RUNNERS = /* @__PURE__ */ new Set([
  "flock",
  "su",
  "runuser",
  "script"
]);
function flockCommandPayload(words) {
  const runner = runnerIndex(words, COMMAND_STRING_RUNNERS);
  if (runner < 0) return null;
  for (let index = runner + 1; index < words.length; index++) {
    const word = words[index];
    if (word === "--command") return words[index + 1] ?? null;
    if (word.startsWith("--command=")) return word.slice("--command=".length);
    const short = clusterFlagValue(word, "c", "first");
    if (short !== null) return short || (words[index + 1] ?? null);
  }
  return null;
}
function tokenizeShellCommandDetailed(command, depth = 0) {
  if (typeof command !== "string") return { failure: "syntax" };
  const segments = [];
  let words = [];
  let scripts = [];
  let hereStrings = [];
  let pipedInto = false;
  let casePattern = false;
  let cleanLineEnd = 0;
  let current = "";
  let started = false;
  let wordsOpenCommand = true;
  let failure = null;
  const heredocs = [];
  let index = 0;
  const fail = (reason) => {
    if (failure !== "too-deep") failure = reason;
  };
  const followNested = (bodies) => {
    const nested = [];
    for (const body of bodies) {
      if (depth >= MAX_NESTED_SHELL_DEPTH) {
        fail("too-deep");
        continue;
      }
      const inner = tokenizeShellCommandDetailed(body, depth + 1);
      if (inner.failure) fail(inner.failure);
      else nested.push(...inner.segments);
    }
    return nested;
  };
  const flushWord = () => {
    if (!started) return;
    words.push(current);
    wordsOpenCommand &&= OPENING_RESERVED_WORDS.has(current) || ARITHMETIC_LEADERS.has(current);
    current = "";
    started = false;
  };
  const flushSegment = () => {
    flushWord();
    casePattern = nextIsCasePattern(words, casePattern);
    const segment = { words };
    const payload = nestedShellPayload(words);
    const fed = segmentShellReadsStdin(words) ? hereStrings : [];
    const nested = followNested([
      ...scripts,
      ...fed,
      ...payload === null ? [] : [payload]
    ]);
    if (nested.length > 0) segment.nested = nested;
    if (payload !== null && commandWordIndex(words, "eval") >= 0) {
      segment.inline = true;
    }
    if (pipedInto && words.length > 0) {
      segment.pipeline = true;
      pipedInto = false;
    }
    segments.push(segment);
    words = [];
    wordsOpenCommand = true;
    scripts = [];
    hereStrings = [];
  };
  const append = (value) => {
    current += value;
    started = true;
  };
  const noteSeparator = (separator) => {
    const ended = segments[segments.length - 1];
    if (ended) ended.after = separator;
    if (CASE_BRANCH_ENDS.has(separator)) casePattern = true;
    if (separator === ")") casePattern = false;
    if (separator !== "|" && separator !== "|&") return;
    if (ended) ended.pipeline = true;
    pipedInto = true;
  };
  const expansions = [];
  const readExpansion = (at) => {
    const inside = expansions[expansions.length - 1];
    const opened = expansionOpener(command, at, {
      current,
      words,
      inside,
      inCase: casePattern
    });
    if (opened) {
      expansions.push(opened.closer);
      append(command.slice(at, opened.next));
      return opened.next;
    }
    if (inside === void 0 || readsOnItsOwn(command, at)) return null;
    if (command[at] === inside) expansions.pop();
    append(command[at]);
    return at + 1;
  };
  const readWord = (from) => readShellWord(command, from);
  const followHeredocSubstitutions = (doc, body) => {
    const substitutions = substitutionBodies(body);
    if (substitutions === null) {
      fail("syntax");
      return;
    }
    const owner = segments[doc.owner];
    if (owner) attachNested(owner, followNested(substitutions));
  };
  const followHeredoc = (doc, body, terminated) => {
    const owner = segments[doc.owner];
    if (owner && (!terminated || segmentShellReadsStdin(owner.words))) {
      attachNested(owner, followNested([body]));
    } else if (doc.expand) {
      followHeredocSubstitutions(doc, body);
    }
  };
  const readRedirectionTarget = (redirection) => {
    if (redirection.heredoc) {
      const delimiter = readWord(redirection.next);
      const text = command.slice(redirection.next, delimiter?.next);
      if (!delimiter || expandingDelimiter(text)) return null;
      heredocs.push({
        delimiter: delimiter.value,
        stripTabs: redirection.stripTabs,
        expand: !delimiter.quoted,
        owner: segments.length
      });
      return delimiter.next;
    }
    const target = readWord(redirection.next);
    if (!target) return null;
    const targetScripts = substitutionBodies(
      command.slice(redirection.next, target.next)
    );
    if (targetScripts === null) return null;
    scripts.push(...targetScripts);
    if (redirection.hereString) hereStrings.push(target.value);
    return target.next;
  };
  const readArithmeticCommand = (at) => {
    if (started || !wordsOpenCommand || !command.startsWith("((", at)) {
      return null;
    }
    const end = matchingParenthesis(command, at, true);
    if (end < 0) return "unterminated";
    const substitutions = substitutionBodies(command.slice(at + 2, end - 1));
    if (substitutions === null) return "unterminated";
    scripts.push(command.slice(at + 1, end), ...substitutions);
    return end + 1;
  };
  const readEmbedded = (at) => {
    const arithmetic = readArithmeticCommand(at);
    if (arithmetic !== null) return arithmetic;
    const substitution = scanSubstitution(command, at);
    if (substitution === "unterminated" || substitution === null) {
      return substitution;
    }
    append(command.slice(at, substitution.next));
    scripts.push(...substitution.bodies);
    return substitution.next;
  };
  const consumeHeredocBodies = (from) => {
    let cursor = from;
    while (heredocs.length > 0) {
      const doc = heredocs.shift();
      if (!doc) break;
      const read = readHeredocBody(command, doc, cursor);
      cursor = read.next;
      followHeredoc(doc, read.body, read.terminated);
    }
    return cursor;
  };
  const readLineBreak = (at) => {
    if (command[at] !== "\n") return null;
    flushSegment();
    noteSeparator("\n");
    const next = consumeHeredocBodies(at + 1);
    if (failure === null) cleanLineEnd = next;
    return next;
  };
  const failedHere = () => ({
    failure: "syntax",
    parsedUpTo: cleanLineEnd
  });
  const finish = () => {
    if (expansions.length > 0) return failedHere();
    return failure ? { failure, parsedUpTo: cleanLineEnd } : { segments };
  };
  while (index < command.length && failure !== "syntax") {
    const char = command[index];
    const early = readExpansion(index) ?? readLineBreak(index);
    if (early !== null) {
      index = early;
      continue;
    }
    if (char === "#" && !started) {
      const end = command.indexOf("\n", index);
      index = end < 0 ? command.length : end;
      continue;
    }
    if (char === "\\") {
      if (index + 1 >= command.length) return failedHere();
      if (command[index + 1] === "\n") {
        index += 2;
        continue;
      }
      append(command[index + 1]);
      index += 2;
      continue;
    }
    if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) return failedHere();
      append(command.slice(index + 1, end));
      index = end + 1;
      continue;
    }
    if (char === '"') {
      const scanned = scanDoubleQuoted(command, index);
      if (!scanned) return failedHere();
      append(scanned.value);
      scripts.push(...scanned.substitutions);
      index = scanned.next;
      continue;
    }
    if (char === "$" && command[index + 1] === "'") {
      const scanned = scanDollarQuoted(command, index + 1);
      if (!scanned) return failedHere();
      append(scanned.value);
      index = scanned.next;
      continue;
    }
    const embedded = readEmbedded(index);
    if (embedded === "unterminated") return failedHere();
    if (embedded !== null) {
      index = embedded;
      continue;
    }
    const redirection = scanRedirection(command, index, current, started);
    if (redirection) {
      if (redirection.consumedFdDigits) {
        current = current.slice(0, current.length - redirection.fdDigits);
        started = current.length > 0;
      }
      flushWord();
      const next = readRedirectionTarget(redirection);
      if (next === null) return failedHere();
      index = next;
      continue;
    }
    const separator = separatorAt(command, index);
    if (separator) {
      flushSegment();
      noteSeparator(separator);
      if (separator === "(" || separator === ")") {
        segments.push({
          words: [],
          subshell: separator === "(" ? "open" : "close"
        });
      }
      index += separator.length;
      continue;
    }
    if (WHITESPACE.test(char)) {
      flushWord();
      index++;
      continue;
    }
    append(char);
    index++;
  }
  flushSegment();
  return finish();
}
function expansionOpener(command, at, word) {
  const pair = command.slice(at, at + 2);
  const closer = SPAN_OPENERS.get(pair);
  if (closer && opensSpan(command, at, closer, word.inside)) {
    return { closer, next: at + 2 };
  }
  const char = command[at];
  const nests = NESTED_OPENERS.get(word.inside ?? "") === char;
  const subscript = char === "[" && !word.inCase && /^[A-Za-z_][A-Za-z0-9_]*$/.test(word.current) && word.words.every(precedesAssignment);
  return nests || subscript ? { closer: char === "[" ? "]" : ")", next: at + 1 } : null;
}
function opensSpan(command, at, closer, inside) {
  if (closer !== ")") return true;
  const outside = inside === void 0 || inside === ")";
  return outside && !/^[ \t]*\)/.test(command.slice(at + 2, at + 64));
}
function precedesAssignment(word) {
  return ENV_ASSIGNMENT_RE.test(word) || OPENING_RESERVED_WORDS.has(word) || ARITHMETIC_LEADERS.has(word);
}
function nextIsCasePattern(words, pattern) {
  const start = words.findIndex((word) => !OPENING_RESERVED_WORDS.has(word));
  if (words[start] === "esac") return false;
  if (pattern) return true;
  return words[start] === "case" && words[start + 2] === "in";
}
var SPAN_OPENERS = /* @__PURE__ */ new Map([
  ["${", "}"],
  ["$[", "]"],
  ["@(", ")"],
  ["+(", ")"],
  ["?(", ")"],
  ["*(", ")"]
]);
var NESTED_OPENERS = /* @__PURE__ */ new Map([
  ["]", "["],
  [")", "("]
]);
function readsOnItsOwn(command, at) {
  const char = command[at];
  if (char === "`" || char === "'" || char === '"' || char === "\\") {
    return true;
  }
  const next = command[at + 1];
  return char === "$" && next === "'" || "$<>".includes(char) && next === "(";
}
function heredocEnd(command, at) {
  const opener = readHeredocOpener(command, at);
  if (!opener) return at + 1;
  const lineEnd = command.indexOf("\n", opener.next);
  return lineEnd < 0 ? -1 : heredocBodyEnd(command, lineEnd + 1, opener);
}
function opaqueSpanEnd(command, index, arithmetic) {
  const char = command[index];
  if (char === "\\") return index + 1;
  if (char === "'" || char === '"') return command.indexOf(char, index + 1);
  const heredoc = !arithmetic && command.startsWith("<<", index) && command[index + 2] !== "<";
  return heredoc ? heredocEnd(command, index) : null;
}
function readHeredocOpener(command, at) {
  let cursor = at + 2;
  const stripTabs = command[cursor] === "-";
  if (stripTabs) cursor++;
  const word = readShellWord(command, cursor);
  if (!word || word.value === "") return null;
  if (expandingDelimiter(command.slice(cursor, word.next))) return null;
  return { delimiter: word.value, stripTabs, next: word.next };
}
function readShellWord(command, from) {
  let cursor = from;
  while (cursor < command.length && WHITESPACE.test(command[cursor])) {
    if (command[cursor] === "\n") {
      return { value: "", next: cursor, quoted: false };
    }
    cursor++;
  }
  let value = "";
  let quoted = false;
  while (cursor < command.length && !isWordEnd(command, cursor)) {
    const span = quotedSpan(command, cursor);
    if (span === null) return null;
    quoted ||= span.quoted;
    value += span.value;
    cursor = span.next;
  }
  return { value, next: cursor, quoted };
}
function isWordEnd(command, at) {
  const char = command[at];
  return WHITESPACE.test(char) || char === "<" || char === ">" || isSeparatorStart(command, at);
}
function expandingDelimiter(text) {
  return /[$`]/.test(text);
}
function quotedSpan(command, at) {
  const char = command[at];
  if (char === "\\") {
    if (at + 1 >= command.length) return null;
    return { value: command[at + 1], next: at + 2, quoted: true };
  }
  if (char !== "'" && char !== '"') {
    return { value: char, next: at + 1, quoted: false };
  }
  const end = command.indexOf(char, at + 1);
  if (end < 0) return null;
  return { value: command.slice(at + 1, end), next: end + 1, quoted: true };
}
function heredocBodyEnd(command, from, opener) {
  let lineStart = from;
  for (; ; ) {
    const end = command.indexOf("\n", lineStart);
    const raw = command.slice(lineStart, end < 0 ? command.length : end);
    const line = opener.stripTabs ? raw.replace(/^\t+/, "") : raw;
    if (line === opener.delimiter) {
      return (end < 0 ? command.length : end) - 1;
    }
    if (end < 0) return -1;
    lineStart = end + 1;
  }
}
function attachNested(segment, nested) {
  if (nested.length > 0)
    segment.nested = [...segment.nested ?? [], ...nested];
}
function readHeredocBody(command, doc, from) {
  const body = [];
  let cursor = from;
  for (; ; ) {
    const end = command.indexOf("\n", cursor);
    const raw = command.slice(cursor, end < 0 ? command.length : end);
    const line = doc.stripTabs ? raw.replace(/^\t+/, "") : raw;
    cursor = end < 0 ? command.length : end + 1;
    const terminated = line === doc.delimiter;
    if (!terminated) body.push(line);
    if (terminated || end < 0) {
      return { body: body.join("\n"), next: cursor, terminated };
    }
  }
}
function scanSubstitution(command, index) {
  const char = command[index];
  if (char === "`") {
    const end2 = command.indexOf("`", index + 1);
    if (end2 < 0) return "unterminated";
    return { next: end2 + 1, bodies: [command.slice(index + 1, end2)] };
  }
  const opensParen = (char === "$" || char === "<" || char === ">") && command[index + 1] === "(";
  if (!opensParen) return null;
  const arithmetic = char === "$" && command[index + 2] === "(";
  const end = matchingParenthesis(command, index + 1, arithmetic);
  if (end < 0) return "unterminated";
  const inner = command.slice(index + 2, end);
  if (char !== "$" || command[index + 2] !== "(") {
    return { next: end + 1, bodies: [inner] };
  }
  const bodies = substitutionBodies(inner);
  return bodies === null ? "unterminated" : { next: end + 1, bodies };
}
function substitutionBodies(text) {
  const bodies = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === "\\") {
      index++;
      continue;
    }
    if (text[index] !== "`" && text[index] !== "$") continue;
    const substitution = scanSubstitution(text, index);
    if (substitution === "unterminated") return null;
    if (!substitution) continue;
    bodies.push(...substitution.bodies);
    index = substitution.next - 1;
  }
  return bodies;
}
function scanDoubleQuoted(command, start) {
  let value = "";
  const substitutions = [];
  let index = start + 1;
  while (index < command.length) {
    if (command[index] === '"')
      return { value, next: index + 1, substitutions };
    const step = doubleQuotedStep(command, index);
    if (!step) return null;
    value += step.text;
    substitutions.push(...step.bodies);
    index = step.next;
  }
  return null;
}
function doubleQuotedStep(command, index) {
  const char = command[index];
  if (char === "\\" && index + 1 < command.length) {
    return { text: command[index + 1], next: index + 2, bodies: [] };
  }
  if (char === "`" || char === "$" && command[index + 1] === "(") {
    const substitution = scanSubstitution(command, index);
    if (substitution === "unterminated" || !substitution) return null;
    return {
      text: command.slice(index, substitution.next),
      next: substitution.next,
      bodies: substitution.bodies
    };
  }
  return { text: char, next: index + 1, bodies: [] };
}
var ANSI_C_ESCAPES = {
  a: "\x07",
  b: "\b",
  e: "\x1B",
  E: "\x1B",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "	",
  v: "\v"
};
function scanDollarQuoted(command, start) {
  let value = "";
  let index = start + 1;
  while (index < command.length) {
    const char = command[index];
    if (char === "'") return { value, next: index + 1 };
    if (char !== "\\" || index + 1 >= command.length) {
      value += char;
      index++;
      continue;
    }
    const decoded = decodeAnsiCEscape(command, index + 1);
    value += decoded.value;
    index = decoded.next;
  }
  return null;
}
function decodeAnsiCEscape(command, at) {
  const letter = command[at];
  const numeric = /^x([0-9A-Fa-f]{1,2})/.exec(command.slice(at)) ?? /^u([0-9A-Fa-f]{1,4})/.exec(command.slice(at)) ?? /^U([0-9A-Fa-f]{1,8})/.exec(command.slice(at));
  if (numeric) {
    return {
      value: String.fromCodePoint(Number.parseInt(numeric[1], 16)),
      next: at + numeric[0].length
    };
  }
  const octal = /^[0-7]{1,3}/.exec(command.slice(at));
  if (octal) {
    return {
      value: String.fromCharCode(Number.parseInt(octal[0], 8)),
      next: at + octal[0].length
    };
  }
  return { value: ANSI_C_ESCAPES[letter] ?? letter, next: at + 1 };
}
function matchingParenthesis(command, open, arithmetic = false) {
  let depth = 0;
  for (let index = open; index < command.length; index++) {
    const opaqueEnd = opaqueSpanEnd(command, index, arithmetic);
    if (opaqueEnd !== null) {
      if (opaqueEnd < 0) return -1;
      index = opaqueEnd;
      continue;
    }
    const char = command[index];
    if (char === "(") depth++;
    else if (char === ")") {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}
var SEPARATORS = [
  "&&",
  "||",
  ";;&",
  ";;",
  ";&",
  ";",
  "|&",
  "|",
  "&",
  "(",
  ")"
];
var CASE_BRANCH_ENDS = /* @__PURE__ */ new Set([
  ";;",
  ";&",
  ";;&"
]);
function separatorAt(command, index) {
  for (const separator of SEPARATORS) {
    if (command.startsWith(separator, index)) return separator;
  }
  return null;
}
function isSeparatorStart(command, index) {
  return separatorAt(command, index) !== null;
}
function scanRedirection(command, index, current, started) {
  const char = command[index];
  if (char === "&") {
    if (command[index + 1] !== ">") return null;
    return {
      next: index + (command.startsWith("&>>", index) ? 3 : 2),
      heredoc: false,
      stripTabs: false,
      consumedFdDigits: false,
      fdDigits: 0
    };
  }
  if (char !== "<" && char !== ">") return null;
  const isFdPrefixed = started && /^\d+$/.test(current);
  const fdDigits = isFdPrefixed ? current.length : 0;
  if (command.startsWith("<<<", index)) {
    return {
      next: index + 3,
      heredoc: false,
      hereString: true,
      stripTabs: false,
      consumedFdDigits: isFdPrefixed,
      fdDigits
    };
  }
  if (command.startsWith("<<", index)) {
    const stripTabs = command[index + 2] === "-";
    return {
      next: index + (stripTabs ? 3 : 2),
      heredoc: true,
      stripTabs,
      consumedFdDigits: isFdPrefixed,
      fdDigits
    };
  }
  let length = 1;
  const next = command[index + 1];
  if (next === ">" || next === "&" || next === "|") length = 2;
  return {
    next: index + length,
    heredoc: false,
    stripTabs: false,
    consumedFdDigits: isFdPrefixed,
    fdDigits
  };
}
var ENV_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
var ARITHMETIC_LEADERS = /* @__PURE__ */ new Set([
  "for",
  "time",
  "-p",
  "coproc"
]);
var OPENING_RESERVED_WORDS = /* @__PURE__ */ new Set([
  "{",
  "!",
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until"
]);
var PREFIX_VALUE_OPTIONS = /* @__PURE__ */ new Map([
  [
    "sudo",
    /* @__PURE__ */ new Set(["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U", "-T"])
  ],
  ["env", /* @__PURE__ */ new Set(["-u", "-C", "-S", "--unset", "--chdir"])],
  ["command", /* @__PURE__ */ new Set()],
  ["exec", /* @__PURE__ */ new Set(["-a"])],
  ["time", /* @__PURE__ */ new Set(["-f", "-o"])],
  ["nohup", /* @__PURE__ */ new Set()],
  ["timeout", /* @__PURE__ */ new Set(["-s", "-k", "--signal", "--kill-after"])],
  ["builtin", /* @__PURE__ */ new Set()],
  ["doas", /* @__PURE__ */ new Set(["-u", "-C"])],
  ["nice", /* @__PURE__ */ new Set(["-n", "--adjustment"])],
  ["setsid", /* @__PURE__ */ new Set()],
  ["stdbuf", /* @__PURE__ */ new Set(["-i", "-o", "-e", "--input", "--output", "--error"])],
  ["ionice", /* @__PURE__ */ new Set(["-c", "-n", "-p", "--class", "--classdata", "--pid"])],
  ["flock", /* @__PURE__ */ new Set(["-w", "-E", "--timeout", "--conflict-exit-code"])],
  ["taskset", /* @__PURE__ */ new Set()],
  ["chrt", /* @__PURE__ */ new Set()],
  [
    "xargs",
    /* @__PURE__ */ new Set([
      "-n",
      "-L",
      "-I",
      "-P",
      "-s",
      "-d",
      "-E",
      "-a",
      "--max-args",
      "--max-lines",
      "--replace",
      "--max-procs",
      "--max-chars",
      "--delimiter",
      "--eof",
      "--arg-file"
    ])
  ]
]);
var PREFIX_POSITIONALS = /* @__PURE__ */ new Map([
  ["timeout", 1],
  ["flock", 1],
  ["taskset", 1],
  ["chrt", 1]
]);
function skipPrefixOptions(words, index, valueOptions) {
  let at = index;
  while (at < words.length && words[at].startsWith("-") && words[at] !== "-") {
    if (words[at] === "--") return at + 1;
    at += takesValue(words[at], valueOptions) ? 2 : 1;
  }
  return at;
}
function takesValue(word, valueOptions) {
  if (valueOptions.has(word)) return true;
  if (!/^-[A-Za-z0-9]{2,}$/.test(word)) return false;
  for (let at = 1; at < word.length; at++) {
    if (valueOptions.has(`-${word[at]}`)) return at === word.length - 1;
  }
  return false;
}
function commandWordIndex(words, name) {
  const index = commandPosition(words);
  return index >= 0 && commandName(words[index]) === name ? index : -1;
}
function commandPosition(words) {
  let index = skipOpeners(words, 0);
  let next = skipCommandPrefix(words, index);
  while (next !== index) {
    if (next < 0) return -1;
    index = skipOpeners(words, next);
    next = skipCommandPrefix(words, index);
  }
  return index < words.length ? index : -1;
}
function xargsModeAt(words, position) {
  const at = words.slice(0, position).findIndex((word) => commandName(word) === "xargs");
  if (at < 0) return "none";
  return xargsReplaceString(words, position) === null ? "append" : "replace";
}
function commandName(word) {
  if (word === void 0) return void 0;
  const separator = Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\"));
  return word.slice(separator + 1).replace(/\.exe$/i, "");
}
function skipOpeners(words, index) {
  let at = index;
  for (; ; ) {
    const word = words[at];
    if (word === void 0) return at;
    if (OPENING_RESERVED_WORDS.has(word) || ENV_ASSIGNMENT_RE.test(word)) {
      at++;
    } else {
      const named = namedOpenerWidth(words, at);
      if (named === 0) return at;
      at += named;
    }
  }
}
function namedOpenerWidth(words, at) {
  if (words[at] === "function") return words[at + 1] === void 0 ? 1 : 2;
  if (words[at] !== "coproc") return 0;
  return words[at + 2] === "{" ? 2 : 1;
}
function skipCommandPrefix(words, index) {
  const prefix = commandName(words[index]) ?? "";
  const valueOptions = PREFIX_VALUE_OPTIONS.get(prefix);
  if (!valueOptions) return index;
  if (prefix === "command" && isLookupOnly(words, index + 1)) return -1;
  const end = skipPrefixOptions(words, index + 1, valueOptions);
  return end + (PREFIX_POSITIONALS.get(prefix) ?? 0);
}
function isLookupOnly(words, index) {
  for (let at = index; words[at]?.startsWith("-"); at++) {
    if (/^-[A-Za-z]*[vV]/.test(words[at])) return true;
  }
  return false;
}
var GIT_GLOBAL_VALUE_OPTIONS = /* @__PURE__ */ new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env"
]);
var GIT_GLOBAL_FLAGS = /* @__PURE__ */ new Set([
  "--no-pager",
  "--paginate",
  "-p",
  "--bare",
  "--no-replace-objects",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--noglob-pathspecs",
  "--icase-pathspecs",
  "--no-optional-locks"
]);
var GIT_DIRECTORY_OPTIONS = /* @__PURE__ */ new Set(["-C"]);
var GIT_CONFIG_OPTIONS = /* @__PURE__ */ new Set(["-c", "--config-env"]);
function parseGitCommand(words) {
  const gitIndex = commandWordIndex(words, "git");
  if (gitIndex < 0) return null;
  const globals = { chdirs: [], configs: [], redirected: false };
  let index = gitIndex + 1;
  while (index < words.length && words[index].startsWith("-")) {
    index = applyGitGlobalOption(words, index, globals);
    if (index < 0) return { ...globals, args: [] };
  }
  const subcommand = words[index];
  return {
    ...globals,
    subcommand,
    args: subcommand === void 0 ? [] : words.slice(index + 1)
  };
}
function applyGitGlobalOption(words, index, globals) {
  const word = words[index];
  const [name] = word.split("=", 1);
  if (GIT_GLOBAL_FLAGS.has(word)) return index + 1;
  if (word.includes("=") && GIT_GLOBAL_VALUE_OPTIONS.has(name)) {
    recordGitGlobalValue(name, word.slice(name.length + 1), globals);
    return index + 1;
  }
  if (word.startsWith("-C") && word.length > 2) {
    globals.chdirs.push(word.slice(2));
    return index + 1;
  }
  if (GIT_GLOBAL_VALUE_OPTIONS.has(word)) {
    const value = words[index + 1];
    if (value === void 0) {
      globals.redirected = true;
      return -1;
    }
    recordGitGlobalValue(word, value, globals);
    return index + 2;
  }
  globals.redirected = true;
  return index + 1;
}
function recordGitGlobalValue(name, value, globals) {
  if (GIT_DIRECTORY_OPTIONS.has(name)) globals.chdirs.push(value);
  else globals.redirected = true;
  if (GIT_CONFIG_OPTIONS.has(name)) globals.configs.push(value);
}
function hasNewBranchFlag(args, flags) {
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--") return false;
    if (flags.includes(args[index])) {
      const name = args[index + 1];
      return name !== void 0 && name.length > 0 && !name.startsWith("-");
    }
  }
  return false;
}
function flattenShellSegments(segments) {
  return segments.flatMap(
    (segment) => segment.nested ? [segment, ...flattenShellSegments(segment.nested)] : [segment]
  );
}
function isRuntimeWord(word) {
  if (word === void 0) return false;
  return /[$`*?]/.test(word) || /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(word) || /\[[^\]]+\]/.test(word);
}
var PLAIN_PROGRAM_RE = /^[A-Za-z0-9._+-]+$/;
function isRuntimeProgram(word) {
  return isRuntimeWord(word) && !PLAIN_PROGRAM_RE.test(commandName(word) ?? "");
}
var ASSIGNMENT_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
function assignedValues(segments) {
  const values = /* @__PURE__ */ new Map();
  const add = (name, value) => {
    const list = values.get(name);
    if (list) list.push(value);
    else values.set(name, [value]);
  };
  for (const { words } of segments) {
    for (const word of words) {
      const match = ASSIGNMENT_RE.exec(word);
      if (match) add(match[1], match[2]);
    }
    const forIndex = words.indexOf("for");
    if (forIndex >= 0 && words[forIndex + 2] === "in") {
      for (const value of words.slice(forIndex + 3)) {
        add(words[forIndex + 1], value);
      }
    }
  }
  return values;
}
function definedFunctions(segments) {
  const names = /* @__PURE__ */ new Set();
  const meaningful = segments.filter(
    (segment) => segment.subshell || segment.words.length > 0
  );
  meaningful.forEach((segment, index) => {
    const { words } = segment;
    if (words[0] === "function" && words[1]) names.add(words[1]);
    const opens = meaningful[index + 1]?.subshell === "open";
    const closes = meaningful[index + 2]?.subshell === "close";
    if (words.length === 1 && opens && closes) names.add(words[0]);
  });
  return names;
}
function candidateTokens(word, values) {
  const texts = [word];
  for (const match of word.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) {
    texts.push(...values.get(match[1]) ?? []);
  }
  return texts.flatMap(
    (text) => text.split(/[^A-Za-z0-9_./=-]+/).filter(Boolean)
  );
}
function namesGatedMutation(tokens) {
  return tokens.some(
    (token, index) => token === "push" || token === "pr" && GH_PR_CREATE.has(tokens[index + 1] ?? "") || (token === "checkout" || token === "switch") && tokens.slice(index + 1).some((arg) => NEW_BRANCH_FLAGS.includes(arg))
  );
}
var GH_PR_CREATE = /* @__PURE__ */ new Set(["create", "new"]);
var GATED_PROGRAMS = /* @__PURE__ */ new Set(["git", "gh"]);
function ghCommandWords(words, ghIndex) {
  const found = [];
  for (let index = ghIndex + 1; index < words.length && found.length < 2; ) {
    const word = words[index];
    if (word === "-R" || word === "--repo") index += 2;
    else if (word.startsWith("-")) index++;
    else {
      found.push(word);
      index++;
    }
  }
  return found;
}
function xargsReplaceString(words, position) {
  const at = words.slice(0, position).findIndex((word) => commandName(word) === "xargs");
  if (at < 0) return null;
  for (let index = at + 1; index < position; index++) {
    const word = words[index];
    if (word === "--replace") return "{}";
    if (word.startsWith("--replace=")) return word.slice("--replace=".length);
    const short = /^-[0-9A-Za-z]*?([Ii])(.*)$/.exec(word);
    if (!short) continue;
    if (short[2] !== "") return short[2];
    return short[1] === "I" ? words[index + 1] ?? null : "{}";
  }
  return null;
}
function unresolvedSegmentReason(words, context) {
  const position = commandPosition(words);
  if (position < 0) return null;
  const word = words[position];
  if (isRuntimeProgram(word) || context.functions.has(word)) {
    return runtimeProgramReason(words, position, context);
  }
  const program = commandName(word) ?? "";
  if (program === "git") return gitSubcommandReason(words, position);
  if (program === "gh") return ghCommandReason(words, position);
  if (SHELL_WRAPPERS.includes(program) || program === "source" || program === ".") {
    return stdinScriptReason(words, position, context);
  }
  return null;
}
function runtimeProgramReason(words, position, context) {
  const programTokens = candidateTokens(words[position], context.values);
  const args = words.slice(position + 1);
  const argTokens = args.flatMap((arg) => candidateTokens(arg, context.values));
  const mayBeGitOrGh = programTokens.some(
    (token) => GATED_PROGRAMS.has(commandName(token) ?? "")
  );
  const suspect = namesGatedMutation([...programTokens, ...argTokens]) || mayBeGitOrGh && args.some((arg) => isRuntimeWord(arg));
  return suspect ? `it runs a program named by a variable, substitution or function (${words[position]}), so Spellguard cannot tell whether it is a git or gh mutation` : null;
}
function gitSubcommandReason(words, position) {
  const git = parseGitCommand(words);
  if (!git) return null;
  const placeholder = xargsReplaceString(words, position);
  const fromInput = (word) => placeholder !== null && word !== void 0 && word.includes(placeholder);
  if (git.subcommand === void 0) {
    return xargsModeAt(words, position) === "none" ? null : "xargs supplies the git subcommand from its input";
  }
  if (isRuntimeWord(git.subcommand) || fromInput(git.subcommand)) {
    return `the git subcommand is only known when the command runs (${git.subcommand})`;
  }
  if (git.configs.some((config) => /^alias\./i.test(config) || fromInput(config))) {
    return "the command sets git configuration inline that can redefine its subcommand (-c alias.\u2026)";
  }
  return null;
}
var CONFIG_WRITE_OPTIONS = /* @__PURE__ */ new Set([
  "--add",
  "--unset",
  "--unset-all",
  "--replace-all",
  "--rename-section",
  "--remove-section",
  "--edit",
  "-e"
]);
function configArgsWrite(args) {
  const [first] = args;
  if (first === "set" || first === "unset") return true;
  if (first === "get" || first === "list") return false;
  if (args.some((arg) => CONFIG_WRITE_OPTIONS.has(arg))) return true;
  if (args.some(
    (arg) => arg.startsWith("--get") || arg === "--list" || arg === "-l"
  )) {
    return false;
  }
  return args.filter((arg) => !arg.startsWith("-")).length >= 2;
}
function ghCommandReason(words, position) {
  const [group, command] = ghCommandWords(words, position);
  if (group === void 0) {
    return xargsModeAt(words, position) === "none" ? null : "xargs supplies the gh command from its input";
  }
  const placeholder = xargsReplaceString(words, position);
  const unknown = (word) => isRuntimeWord(word) || placeholder !== null && word !== void 0 && word.includes(placeholder);
  if (unknown(group)) {
    return `the gh command is only known when the command runs (${group})`;
  }
  return group === "pr" && unknown(command) ? `the gh command is only known when the command runs (pr ${command})` : null;
}
var LOOSE_MUTATION_SCAN = /\bgit\b[\s\S]*\bpush\b|\bgh\b[\s\S]*\bpr\b[\s\S]*\b(?:create|new)\b/;
function stdinScriptReason(words, position, context) {
  return segmentShellReadsStdin(words) && LOOSE_MUTATION_SCAN.test(context.command) ? "it feeds a script to a shell on stdin, which Spellguard does not read" : null;
}
function shellReadsStdin(words, shellIndex) {
  if (shellScriptPayload(words, shellIndex) !== null) return false;
  let index = shellIndex + 1;
  while (index < words.length) {
    const word = words[index];
    if (word === "--" || word === "-") {
      index++;
      break;
    }
    const width = shellOptionWidth(word);
    if (width === 0) break;
    if (clusterHasFlag(word, "s")) return true;
    index += width;
  }
  return index >= words.length || isStdinOperand(words[index]);
}
function isStdinOperand(word) {
  return word === "-" || word === "/dev/stdin" || word === "/dev/fd/0" || word === "/proc/self/fd/0" || word.startsWith("<(");
}
function segmentShellReadsStdin(words) {
  const position = commandPosition(words);
  if (position < 0) return false;
  const program = commandName(words[position]) ?? "";
  if (SHELL_WRAPPERS.includes(program)) return shellReadsStdin(words, position);
  if (program !== "source" && program !== ".") return false;
  return words.slice(position + 1).some(isStdinOperand);
}
function unresolvedMutationReason(segments, command = "") {
  const flat = flattenShellSegments(segments);
  const context = {
    values: assignedValues(flat),
    functions: definedFunctions(flat),
    command
  };
  for (const { words } of flat) {
    const reason = unresolvedSegmentReason(words, context);
    if (reason) return reason;
  }
  return gitAliasWriteReason(flat);
}
function gitAliasWriteReason(flat) {
  const count2 = (test) => flat.filter(({ words }) => test(words)).length;
  const configWrites = count2(gitConfigAliasWrite);
  const environment = count2(
    (words) => words.some((word) => GIT_ALIAS_ENVIRONMENT.test(word))
  );
  const gitCalls = count2((words) => parseGitCommand(words) !== null);
  const defines = configWrites + environment > 0;
  return defines && gitCalls > configWrites ? "the command defines a git alias, so a git command in it may run any subcommand" : null;
}
var GIT_ALIAS_ENVIRONMENT = /^GIT_CONFIG_(?:KEY_\d+|PARAMETERS)=[\s\S]*\balias\./i;
function gitConfigAliasWrite(words) {
  const git = parseGitCommand(words);
  return git?.subcommand === "config" && configArgsWrite(git.args) && git.args.some((arg) => /^alias\./i.test(arg));
}
function segmentGitOp(words) {
  const git = parseGitCommand(words);
  if (!git?.subcommand) return null;
  if (git.subcommand === "push") return "push";
  if (git.subcommand === "checkout" && hasNewBranchFlag(git.args, ["-b", "-B"]))
    return "checkout_new_branch";
  if (git.subcommand === "switch" && hasNewBranchFlag(git.args, ["-b", "-B", "-c"]))
    return "switch_new_branch";
  if (git.subcommand === "commit" && !git.args.includes("--help") && !git.args.includes("-h"))
    return "commit";
  return null;
}
var UNPARSEABLE_GIT_SCAN = /\bgit\b[^\n;&|]*\b(?:push|commit|checkout|switch)\b/;
var UNPARSEABLE_GH_SCAN = /\bgh\b[^\n;&|]*\bpr\s+(?:create|new)\b/;
var SYNTAX_FAILURE_MUTATION_SCAN = /\bpush\b|\bpr\b[\s\S]*\b(?:create|new)\b/;
function failedCommandOps(cmd, failure, parsedUpTo = 0) {
  const ops = /* @__PURE__ */ new Set();
  for (const fragment of failureFragments(cmd, parsedUpTo)) {
    for (const op of detectGitOps(fragment)) ops.add(op);
  }
  const mentions = UNPARSEABLE_GIT_SCAN.test(cmd) || SYNTAX_FAILURE_MUTATION_SCAN.test(cmd);
  if (failure === "too-deep" || mentions) ops.add("unparseable");
  return ops;
}
function failureFragments(cmd, parsedUpTo) {
  const lines = cmd.split("\n");
  if (lines.length < 2) return [];
  return parsedUpTo > 0 ? [cmd.slice(0, parsedUpTo), ...lines] : lines;
}
function detectGitOps(cmd) {
  const ops = /* @__PURE__ */ new Set();
  if (typeof cmd !== "string" || cmd.length === 0) return ops;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  if (tokenized.failure) {
    return failedCommandOps(cmd, tokenized.failure, tokenized.parsedUpTo);
  }
  for (const segment of flattenShellSegments(tokenized.segments)) {
    const op = segmentGitOp(segment.words);
    if (op) ops.add(op);
  }
  if (unresolvedMutationReason(tokenized.segments, cmd)) ops.add("unparseable");
  return ops;
}
var GATE_PRECEDENCE = [
  "push",
  "checkout_new_branch",
  "switch_new_branch",
  "unparseable",
  "commit"
];
function detectGitOp(cmd) {
  const ops = detectGitOps(cmd);
  return GATE_PRECEDENCE.find((op) => ops.has(op)) ?? null;
}
function detectGhPrCreate(cmd) {
  if (typeof cmd !== "string" || cmd.length === 0) return false;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  const segments = tokenized.segments;
  if (!segments) {
    const fragments = failureFragments(cmd, tokenized.parsedUpTo ?? 0);
    return UNPARSEABLE_GH_SCAN.test(cmd) || fragments.some((fragment) => detectGhPrCreate(fragment));
  }
  return flattenShellSegments(segments).some(
    (segment) => isGhPrCreate(segment.words)
  );
}
function isGhPrCreate(words) {
  const ghIndex = commandWordIndex(words, "gh");
  if (ghIndex < 0) return false;
  const prIndex = words.indexOf("pr", ghIndex + 1);
  if (prIndex < 0) return false;
  let next = prIndex + 1;
  while (words[next]?.startsWith("-")) {
    next += words[next] === "-R" || words[next] === "--repo" ? 2 : 1;
  }
  return GH_PR_CREATE.has(words[next] ?? "");
}
var MATERIALIZING_SUBCOMMANDS = /* @__PURE__ */ new Set([
  "merge",
  "rebase",
  "cherry-pick",
  "revert",
  "pull",
  "reset",
  "restore"
]);
var NEW_BRANCH_FLAGS = ["-b", "-B", "-c", "-C"];
var MATERIALIZING_WORDS = /* @__PURE__ */ new Set([
  ...MATERIALIZING_SUBCOMMANDS,
  "stash",
  "checkout",
  "switch"
]);

// ../coding-agent-core/src/lib/observation-emitter.ts
import { randomUUID as randomUUID2 } from "node:crypto";
var WHITELIST_FIELDS = [
  "event_uuid",
  "agent_id",
  "scoped_token_id",
  "operation_type",
  "target",
  "timestamp",
  "client_session_id"
];
var WHITELIST_TARGET_FIELDS = [
  "owner",
  "repo",
  "branch",
  "head_sha",
  "pr_number",
  "commits_count",
  "commit_message"
];
function buildObservationEvent(input) {
  if (typeof input.target.owner !== "string" || input.target.owner.length === 0) {
    throw new Error(
      "buildObservationEvent: target.owner must be a non-empty string"
    );
  }
  if (typeof input.target.repo !== "string" || input.target.repo.length === 0) {
    throw new Error(
      "buildObservationEvent: target.repo must be a non-empty string"
    );
  }
  const target = {
    owner: input.target.owner.toLowerCase(),
    repo: input.target.repo.toLowerCase()
  };
  for (const key of WHITELIST_TARGET_FIELDS) {
    const v = input.target[key];
    if (v !== void 0 && key !== "owner" && key !== "repo") {
      target[key] = v;
    }
  }
  return {
    event_uuid: input.eventUuid ?? randomUUID2(),
    agent_id: input.agentId,
    scoped_token_id: input.scopedTokenId,
    operation_type: input.operationType,
    target,
    timestamp: input.timestamp ?? (/* @__PURE__ */ new Date()).toISOString(),
    client_session_id: input.clientSessionId
  };
}
var ObservationQueue = class {
  constructor(opts) {
    this.opts = opts;
  }
  opts;
  buf = [];
  enqueue(event) {
    this.buf.push(event);
    if (this.buf.length > this.opts.capacity) {
      this.buf.splice(0, this.buf.length - this.opts.capacity);
    }
  }
  size() {
    return this.buf.length;
  }
  drain() {
    const out = this.buf;
    this.buf = [];
    return out;
  }
  peek() {
    return [...this.buf];
  }
  prepend(events) {
    this.buf = [...events, ...this.buf];
    if (this.buf.length > this.opts.capacity) {
      this.buf.splice(0, this.buf.length - this.opts.capacity);
    }
  }
};
function managementClientFor(opts) {
  const baseUrl = opts.endpoint.replace(/\/v1\/observations\/?$/, "");
  return createManagementClient({
    baseUrl,
    agentId: opts.agentId,
    agentSecret: opts.agentSecret,
    fetchImpl: opts.fetchImpl
  });
}
async function emitOrQueue(event, queue, opts) {
  const api = managementClientFor(opts);
  try {
    const { error, response } = await api.POST("/observations", {
      body: event
    });
    if (!error) return { delivered: true, status: response.status };
    queue.enqueue(event);
    return { delivered: false, status: response.status };
  } catch {
    queue.enqueue(event);
    return { delivered: false };
  }
}
async function flushQueue(queue, opts) {
  const api = managementClientFor(opts);
  let flushed = 0;
  const snapshot = queue.drain();
  for (let i = 0; i < snapshot.length; i++) {
    const event = snapshot[i];
    let ok = false;
    try {
      const { error } = await api.POST("/observations", { body: event });
      ok = !error;
    } catch {
      ok = false;
    }
    if (!ok) {
      queue.prepend(snapshot.slice(i));
      return { flushed, remaining: queue.size() };
    }
    flushed++;
  }
  return { flushed, remaining: queue.size() };
}

// ../coding-agent-core/src/lib/observation-pipeline.ts
import { homedir as homedir4 } from "node:os";
import { join as join13 } from "node:path";

// ../coding-agent-core/src/lib/observation-scope.ts
import { existsSync as existsSync5, readFileSync as readFileSync10 } from "node:fs";
import yaml from "js-yaml";
var STALENESS_MS = 24 * 60 * 60 * 1e3;
function tupleKey(t) {
  return `${t.owner.toLowerCase()}/${t.repo.toLowerCase()}`;
}
function isInEffectiveScope(target, ctx) {
  const ageMs = Date.now() - ctx.cacheRefreshedAt;
  if (ageMs >= STALENESS_MS) return false;
  const key = tupleKey(target);
  const inServer = ctx.serverScope.some((t) => tupleKey(t) === key);
  if (!inServer) return false;
  if (ctx.userAllowlist.length === 0) return true;
  return ctx.userAllowlist.some((t) => tupleKey(t) === key);
}
function loadUserAllowlist(path) {
  if (!existsSync5(path)) return { allowlist: [] };
  let raw;
  try {
    raw = readFileSync10(path, "utf-8");
  } catch (e) {
    return {
      allowlist: [],
      parseError: `read failed: ${e.message}`
    };
  }
  let parsed;
  try {
    parsed = yaml.load(raw);
  } catch (e) {
    return {
      allowlist: [],
      parseError: `yaml parse failed: ${e.message}`
    };
  }
  if (!parsed || typeof parsed !== "object") return { allowlist: [] };
  const list = parsed.allowlist;
  if (!Array.isArray(list)) return { allowlist: [] };
  const out = [];
  for (const entry of list) {
    if (entry && typeof entry === "object" && typeof entry.owner === "string" && typeof entry.repo === "string") {
      out.push({
        owner: entry.owner.toLowerCase(),
        repo: entry.repo.toLowerCase()
      });
    }
  }
  return { allowlist: out };
}

// ../coding-agent-core/src/lib/scope-cache.ts
import {
  chmodSync as chmodSync5,
  existsSync as existsSync6,
  mkdirSync as mkdirSync6,
  readFileSync as readFileSync11,
  writeFileSync as writeFileSync7
} from "node:fs";
import { platform as platform2 } from "node:os";
import { dirname as dirname9 } from "node:path";
var REFRESH_INTERVAL_MS = 30 * 60 * 1e3;
function readScopeCache(path) {
  if (!existsSync6(path)) return null;
  try {
    const raw = readFileSync11(path, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.serverScope) || typeof parsed.refreshedAt !== "number")
      return null;
    return parsed;
  } catch {
    return null;
  }
}
function writeScopeCache(path, scope) {
  mkdirSync6(dirname9(path), { recursive: true });
  writeFileSync7(path, JSON.stringify(scope), { mode: 384 });
  if (platform2() !== "win32") {
    chmodSync5(path, 384);
  }
}
function shouldRefreshCache(cache, now = Date.now()) {
  if (!cache) return true;
  return now - cache.refreshedAt >= REFRESH_INTERVAL_MS;
}

// ../coding-agent-core/src/lib/observation-pipeline.ts
function defaultScopeCachePath() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join13(
    xdg ?? join13(homedir4(), ".config"),
    "spellguard",
    "observation-scope.json"
  );
}
function defaultAllowlistPath() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join13(
    xdg ?? join13(homedir4(), ".config"),
    "spellguard",
    "observation.yaml"
  );
}
async function observeGitOperation(input, deps) {
  const canon = canonicalizeGitRemote(input.remoteUrl);
  if (!canon) return { emitted: false, reason: "invalid_remote" };
  if (canon.isSsh) return { emitted: false, reason: "invalid_remote" };
  const cache = readScopeCache(deps.scopeCachePath ?? defaultScopeCachePath());
  if (!cache) return { emitted: false, reason: "stale_cache" };
  const allowlist = loadUserAllowlist(
    deps.allowlistPath ?? defaultAllowlistPath()
  ).allowlist;
  const inScope = isInEffectiveScope(
    { owner: canon.owner, repo: canon.repo },
    {
      serverScope: cache.serverScope,
      userAllowlist: allowlist,
      cacheRefreshedAt: cache.refreshedAt
    }
  );
  if (!inScope) return { emitted: false, reason: "out_of_scope" };
  const event = buildObservationEvent({
    agentId: input.agentId,
    scopedTokenId: input.scopedTokenId,
    operationType: input.operationType,
    target: {
      owner: canon.owner,
      repo: canon.repo,
      branch: input.branch,
      head_sha: input.headSha,
      pr_number: input.prNumber,
      commits_count: input.commitsCount,
      commit_message: input.commitMessage
    },
    clientSessionId: input.clientSessionId
  });
  const result = await emitOrQueue(event, deps.queue, {
    endpoint: `${deps.spellguardBaseUrl.replace(/\/$/, "")}/v1/observations`,
    agentId: deps.agentId,
    agentSecret: deps.agentSecret,
    fetchImpl: deps.fetchImpl
  });
  return {
    emitted: true,
    reason: result.delivered ? "delivered" : "queued",
    event
  };
}

// ../coding-agent-core/src/lib/shell-tool.ts
var SHELL_TOOL_NAMES = [
  "Bash",
  "bash",
  "Shell",
  "shell",
  "local_shell",
  "exec",
  "exec_command",
  "Execute",
  "execute_command",
  "run_command",
  "run_terminal_cmd",
  "run_terminal_command",
  "run_in_terminal",
  "run_shell_command",
  "PowerShell"
];
var SHELL_TOOL_NAME_SET = new Set(SHELL_TOOL_NAMES);
var MAX_SHELL_COMMAND_LENGTH = 128 * 1024;
var OVERLONG_SHELL_COMMAND_MESSAGE = `This shell command is longer than the ${MAX_SHELL_COMMAND_LENGTH.toLocaleString("en-US")} characters Spellguard reads, so it cannot check the GitHub credential for it, and the call is blocked. Write long content to a file with the file-editing tool, or split the command into shorter ones. This is NOT a credential failure: nothing needs repairing or re-authorizing.`;
var NON_SHELL_COMMAND_TOOLS = /* @__PURE__ */ new Set(["apply_patch"]);
function isShellCommandTool(toolName) {
  return !NON_SHELL_COMMAND_TOOLS.has(toolName);
}

// src/lib/push-blocked-report.ts
import { execFile } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync as mkdirSync8, readFileSync as readFileSync13 } from "node:fs";
import { join as join16 } from "node:path";

// ../secret-scan/src/results.ts
var DEFAULT_SCAN_LIMITS = Object.freeze({
  maxCommits: 1e3,
  maxAddedBytes: 32 * 1024 * 1024,
  timeMs: 6e3,
  maxFindingsPerCommit: 100
});
var EMPTY_COUNTS = Object.freeze({
  files: 0,
  addedLines: 0,
  addedBytes: 0,
  binaryFilesSkipped: 0
});
function notScanned(commitSha, reason, counts = EMPTY_COUNTS) {
  return {
    commitSha,
    outcome: "not_scanned",
    reason,
    findings: [],
    findingsTruncated: 0,
    counts
  };
}

// ../secret-scan/src/git/outgoing.ts
import { readFile } from "node:fs/promises";
import { isAbsolute, join as join14 } from "node:path";

// ../secret-scan/src/git/push-args.ts
var LONG_OPTIONS = [
  "--all",
  "--branches",
  "--prune",
  "--no-prune",
  "--mirror",
  "--dry-run",
  "--no-dry-run",
  "--porcelain",
  "--delete",
  "--no-delete",
  "--tags",
  "--no-tags",
  "--follow-tags",
  "--no-follow-tags",
  "--signed",
  "--no-signed",
  "--atomic",
  "--no-atomic",
  "--push-option",
  "--no-push-option",
  "--receive-pack",
  "--exec",
  "--force",
  "--no-force",
  "--force-with-lease",
  "--no-force-with-lease",
  "--force-if-includes",
  "--no-force-if-includes",
  "--repo",
  "--set-upstream",
  "--no-set-upstream",
  "--thin",
  "--no-thin",
  "--quiet",
  "--verbose",
  "--progress",
  "--no-progress",
  "--recurse-submodules",
  "--no-recurse-submodules",
  "--verify",
  "--no-verify",
  "--ipv4",
  "--ipv6"
];
var LONG_WITH_SEPARATE_VALUE = /* @__PURE__ */ new Set([
  "--push-option",
  "--receive-pack",
  "--exec",
  "--repo"
]);
var SHORT_FLAGS = /* @__PURE__ */ new Set(["v", "q", "u", "f", "n", "d", "4", "6"]);
function longOption(name) {
  if (LONG_OPTIONS.includes(name)) return name;
  const matches = LONG_OPTIONS.filter((option) => option.startsWith(name));
  return matches.length === 1 ? matches[0] : void 0;
}
function markUnreadable(reading, why) {
  reading.unreadable ??= why;
}
var LONG_FLAGS = {
  "--all": (result) => {
    result.allBranches = true;
  },
  "--branches": (result) => {
    result.allBranches = true;
  },
  "--mirror": (result) => {
    result.mirror = true;
  },
  "--tags": (result) => {
    result.tags = true;
  },
  "--no-tags": (result) => {
    result.tags = false;
  },
  "--delete": (result) => {
    result.deleteRefs = true;
  },
  "--no-delete": (result) => {
    result.deleteRefs = false;
  },
  "--dry-run": (result) => {
    result.dryRun = true;
  },
  "--no-dry-run": (result) => {
    result.dryRun = false;
  }
};
function readLongOption(reading, word, next) {
  const equals = word.indexOf("=");
  const written = equals < 0 ? word : word.slice(0, equals);
  const inline = equals < 0 ? void 0 : word.slice(equals + 1);
  const name = longOption(written);
  if (name === void 0) {
    markUnreadable(reading, `unknown option ${written}`);
    return false;
  }
  const takesNext = LONG_WITH_SEPARATE_VALUE.has(name) && inline === void 0;
  if (name === "--repo")
    reading.result.repository ??= takesNext ? next : inline;
  if (Object.hasOwn(LONG_FLAGS, name)) LONG_FLAGS[name](reading.result);
  return takesNext;
}
function readShortCluster(reading, word) {
  const letters = word.slice(1);
  for (let at = 0; at < letters.length; at++) {
    const letter = letters[at];
    if (letter === "o") return at === letters.length - 1;
    if (!SHORT_FLAGS.has(letter)) {
      markUnreadable(reading, `unknown option -${letter}`);
    } else if (letter === "d") {
      reading.result.deleteRefs = true;
    } else if (letter === "n") {
      reading.result.dryRun = true;
    }
  }
  return false;
}
function readRefspecs(reading, words) {
  const { result } = reading;
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (word === "tag") {
      const name = words[index + 1];
      index++;
      if (!name) markUnreadable(reading, "`tag` with no tag name");
      else if (!result.deleteRefs) {
        result.sources.push({
          kind: "expression",
          expression: `refs/tags/${name}`
        });
      }
      continue;
    }
    if (result.deleteRefs) continue;
    const source = refspecSource(word);
    if (source.kind === "expression") result.sources.push(source);
    else if (source.kind === "glob") markUnreadable(reading, "a refspec glob");
  }
}
function parsePushArgs(args) {
  const reading = {
    result: {
      sources: [],
      hasRefspecs: false,
      allBranches: false,
      mirror: false,
      tags: false,
      deleteRefs: false,
      dryRun: false
    },
    positionals: []
  };
  for (let index = 0; index < args.length; index++) {
    const word = args[index];
    if (word === "--") {
      reading.positionals.push(...args.slice(index + 1));
      break;
    }
    if (!word.startsWith("-") || word === "-") {
      reading.positionals.push(word);
    } else if (word.startsWith("--")) {
      if (readLongOption(reading, word, args[index + 1])) index++;
    } else if (readShortCluster(reading, word)) {
      index++;
    }
  }
  const { result, positionals } = reading;
  if (positionals.length > 0) result.repository = positionals[0];
  const refspecWords = positionals.slice(1);
  result.hasRefspecs = refspecWords.length > 0;
  readRefspecs(reading, refspecWords);
  if (reading.unreadable !== void 0) {
    result.unreadable = reading.unreadable;
    result.sources.push({ kind: "widest" });
  }
  return result;
}
function refspecSource(refspec) {
  let spec = refspec.startsWith("+") ? refspec.slice(1) : refspec;
  if (spec.startsWith("^")) return { kind: "negative" };
  if (spec === ":") return { kind: "glob" };
  const colon = spec.lastIndexOf(":");
  if (colon >= 0) spec = spec.slice(0, colon);
  if (spec === "") return { kind: "delete" };
  if (spec.includes("*")) return { kind: "glob" };
  return { kind: "expression", expression: spec === "@" ? "HEAD" : spec };
}

// ../secret-scan/src/git/run-git.ts
import { spawn as spawn2 } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
var FIXED_CONFIG = [
  "core.quotePath=false",
  "color.ui=never",
  "diff.noprefix=false",
  "diff.mnemonicPrefix=false",
  "diff.relative=false",
  "diff.suppressBlankEmpty=false",
  "log.showSignature=false",
  "log.showRoot=true"
];
var DROPPED_ENV = ["GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS", "GIT_PAGER"];
function scannerGitEnv(env = process.env) {
  const out = { ...env };
  for (const name of DROPPED_ENV) delete out[name];
  out.GIT_TERMINAL_PROMPT = "0";
  out.GIT_NO_LAZY_FETCH = "1";
  out.GIT_OPTIONAL_LOCKS = "0";
  return out;
}
function scannerGitArgs(args) {
  return [
    "--no-pager",
    ...FIXED_CONFIG.flatMap((setting) => ["-c", setting]),
    ...args
  ];
}
function streamGitLines(args, options, onLine) {
  return new Promise((resolve7) => {
    let stop = null;
    let settled = false;
    const child = spawn2("git", scannerGitArgs(args), {
      cwd: options.cwd,
      env: scannerGitEnv(options.env),
      stdio: ["pipe", "pipe", "pipe"]
    });
    const halt = (failure, detail) => {
      if (stop) return;
      stop = { failure, detail };
      child.kill("SIGKILL");
    };
    const halted = () => stop;
    const timer = setTimeout(
      () => halt("time_limit", "deadline reached"),
      Math.max(0, options.deadline - Date.now())
    );
    const decoder = new StringDecoder("utf8");
    let pending = "";
    const takeText = (text) => {
      if (halted()) return;
      pending += text;
      let start = 0;
      for (; ; ) {
        const newline = pending.indexOf("\n", start);
        if (newline < 0) break;
        const failure = onLine(pending.slice(start, newline));
        start = newline + 1;
        if (failure) return halt(failure, "stopped by the reader");
        if (Date.now() > options.deadline)
          return halt("time_limit", "deadline reached");
      }
      pending = pending.slice(start);
      if (Buffer.byteLength(pending) > options.maxLineBytes)
        halt("size_limit", "one line is longer than the limit");
    };
    child.stdout.on("data", (chunk) => takeText(decoder.write(chunk)));
    let stderrBytes = 0;
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.length;
    });
    child.stdin.on("error", () => {
    });
    child.stdin.end(options.input ?? "");
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve7(outcome);
    };
    child.on(
      "error",
      (error) => finish({ ok: false, failure: "git_error", detail: error.message })
    );
    child.on("close", (code) => {
      if (!halted()) {
        takeText(decoder.end());
        if (!halted() && pending !== "") {
          const failure = onLine(pending);
          pending = "";
          if (failure) halt(failure, "stopped by the reader");
        }
      }
      const stopped = halted();
      if (stopped) return finish({ ok: false, ...stopped });
      if (code !== 0) {
        return finish({
          ok: false,
          failure: "git_error",
          detail: `git exited ${String(code)} with ${stderrBytes} bytes on stderr`,
          exitCode: code ?? void 0
        });
      }
      finish({ ok: true });
    });
  });
}
async function runGit(args, options) {
  const lines = [];
  const outcome = await streamGitLines(
    args,
    { ...options, maxLineBytes: 1024 * 1024 },
    (line) => {
      lines.push(line);
      return void 0;
    }
  );
  if (!outcome.ok) return outcome;
  return { ok: true, stdout: lines.join("\n") };
}

// ../secret-scan/src/git/outgoing.ts
var HEX_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
async function listOutgoingCommits(input) {
  const push = parsePushArgs(input.args);
  if (push.dryRun && push.unreadable === void 0) {
    return { kind: "nothing", why: "dry_run" };
  }
  const options = { cwd: input.cwd, env: input.env, deadline: input.deadline };
  const [config, head, shallowPath] = await Promise.all([
    runGit(["config", "-z", "--list"], options),
    runGit(["symbolic-ref", "-q", "HEAD"], options),
    runGit(["rev-parse", "--git-path", "shallow"], options)
  ]);
  if (!config.ok) return gitError(config.failure);
  if (!shallowPath.ok) return gitError(shallowPath.failure);
  if (!head.ok && head.exitCode !== 1) return gitError(head.failure);
  const branchRef = head.ok ? head.stdout.trim() : null;
  const branch = branchRef?.startsWith("refs/heads/") ? branchRef.slice("refs/heads/".length) : null;
  const gitConfig = readConfig2(config.stdout);
  const remote = pushRemote(push, gitConfig, branch);
  const positive = positiveRevisions(push, gitConfig, remote, branch);
  if (positive.kind === "nothing") return positive;
  const shas = [];
  if (positive.expressions.length > 0) {
    const resolved = await runGit(
      ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
      {
        ...options,
        input: `${positive.expressions.map((e) => `${e}^{commit}`).join("\n")}
`
      }
    );
    if (!resolved.ok) return gitError(resolved.failure);
    for (const line of resolved.stdout.split("\n")) {
      const [sha, type] = line.split(" ");
      if (type === "commit" && HEX_SHA.test(sha)) shas.push(sha);
    }
  }
  if (shas.length === 0 && positive.pseudo.length === 0) {
    return { kind: "nothing", why: "no_sources" };
  }
  const exclude = remote === null ? "--remotes" : `--remotes=${escapeGlob(remote)}`;
  const listed = await runGit(
    [
      "rev-list",
      "--topo-order",
      `--max-count=${input.maxCommits + 1}`,
      ...shas,
      ...positive.pseudo,
      "--not",
      exclude
    ],
    options
  );
  if (!listed.ok) return gitError(listed.failure);
  const newestFirst = listed.stdout.split("\n").filter((l) => HEX_SHA.test(l));
  const omitted = newestFirst.length > input.maxCommits;
  const kept = newestFirst.slice(0, input.maxCommits).reverse();
  return {
    kind: "commits",
    shas: kept,
    omitted,
    shallowBoundary: await readShallow(input.cwd, shallowPath.stdout.trim()),
    remote
  };
}
function gitError(failure) {
  return { kind: "error", failure };
}
function readConfig2(raw) {
  const values = /* @__PURE__ */ new Map();
  const remotes = /* @__PURE__ */ new Set();
  const remoteByUrl = /* @__PURE__ */ new Map();
  const remotesWithPushRefspec = /* @__PURE__ */ new Set();
  const mirrorRemotes = /* @__PURE__ */ new Set();
  for (const entry of raw.split("\0")) {
    if (entry === "") continue;
    const newline = entry.indexOf("\n");
    const key = newline < 0 ? entry : entry.slice(0, newline);
    const value = newline < 0 ? "" : entry.slice(newline + 1);
    values.set(key, value);
    if (key.startsWith("remote.")) {
      const lastDot = key.lastIndexOf(".");
      if (lastDot > "remote.".length) {
        const name = key.slice("remote.".length, lastDot);
        const variable = key.slice(lastDot + 1);
        remotes.add(name);
        if (variable === "url" || variable === "pushurl") {
          remoteByUrl.set(value, name);
        }
        if (variable === "push") remotesWithPushRefspec.add(name);
        if (variable === "mirror") {
          if (value.toLowerCase() === "true") mirrorRemotes.add(name);
          else mirrorRemotes.delete(name);
        }
      }
    }
  }
  return {
    get: (key) => values.get(key),
    remotes,
    remoteByUrl,
    remotesWithPushRefspec,
    mirrorRemotes
  };
}
function pushRemote(push, config, branch) {
  const named = push.repository;
  if (named !== void 0) {
    if (config.remotes.has(named)) return named;
    return config.remoteByUrl.get(named) ?? null;
  }
  const chosen = (branch !== null ? config.get(`branch.${branch}.pushremote`) : void 0) ?? config.get("remote.pushdefault") ?? (branch !== null ? config.get(`branch.${branch}.remote`) : void 0) ?? "origin";
  return config.remotes.has(chosen) ? chosen : null;
}
function positiveRevisions(push, config, remote, branch) {
  const expressions = [];
  const pseudo = /* @__PURE__ */ new Set();
  for (const source of push.sources) {
    if (source.kind === "widest") {
      pseudo.add("--branches");
      pseudo.add("--tags");
    } else {
      expressions.push(source.expression);
    }
  }
  if (push.mirror) {
    pseudo.add("--branches");
    pseudo.add("--tags");
  }
  if (push.allBranches) pseudo.add("--branches");
  if (push.tags) pseudo.add("--tags");
  const defaultApplies = !push.hasRefspecs && !push.mirror && !push.allBranches && !push.tags;
  if (push.deleteRefs && defaultApplies && push.unreadable === void 0) {
    return { kind: "nothing", why: "delete" };
  }
  if (push.hasRefspecs && expressions.length === 0 && pseudo.size === 0) {
    return { kind: "nothing", why: "delete" };
  }
  if (defaultApplies && push.unreadable === void 0) {
    const pushDefault = config.get("push.default") ?? "simple";
    const hasPushRefspec = remote !== null && config.remotesWithPushRefspec.has(remote);
    const isMirrorRemote = remote !== null && config.mirrorRemotes.has(remote);
    if (isMirrorRemote || hasPushRefspec) {
      pseudo.add("--branches");
      pseudo.add("--tags");
      if (hasPushRefspec) expressions.push("HEAD");
    } else if (pushDefault === "matching") {
      pseudo.add("--branches");
    } else if (pushDefault === "nothing" || branch === null) {
      return { kind: "nothing", why: "no_sources" };
    } else {
      expressions.push(`refs/heads/${branch}`);
    }
  }
  return { kind: "revisions", expressions, pseudo: [...pseudo] };
}
function escapeGlob(name) {
  return name.replace(/[*?[\\]/g, "\\$&");
}
async function readShallow(cwd, path) {
  if (path === "") return /* @__PURE__ */ new Set();
  const absolute = isAbsolute(path) ? path : join14(cwd, path);
  try {
    const text = await readFile(absolute, "utf8");
    return new Set(text.split("\n").filter((line) => HEX_SHA.test(line)));
  } catch {
    return /* @__PURE__ */ new Set();
  }
}

// ../secret-scan/src/categories.ts
var SECRET_CATEGORIES = Object.freeze([
  {
    id: "aws",
    label: "an AWS access key ID",
    pattern: /\b(AKIA[0-9A-Z]{16})\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "github",
    label: "a GitHub token",
    pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "openai",
    label: "an OpenAI API key",
    pattern: /\bsk-[A-Za-z0-9]{48,}\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "anthropic",
    label: "an Anthropic API key",
    pattern: /\bsk-ant-[A-Za-z0-9-]{32,}\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "stripe",
    label: "a Stripe live secret or restricted key",
    pattern: /\b(sk_live_|rk_live_)[A-Za-z0-9]{24,}\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "privateKey",
    label: "a private key header",
    pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "jwt",
    label: "a JSON Web Token",
    pattern: /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "slack",
    label: "a Slack token",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "discord",
    label: "a Discord bot token",
    pattern: /\b[MN][A-Za-z0-9_-]{23}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/,
    confidence: 0.95,
    pushScan: true
  },
  {
    id: "genericApiKey",
    label: "an API key, secret or token assignment",
    pattern: /\b(api[_-]?key|apikey|secret|token)["\s:=]+["']?[A-Za-z0-9_\-]{20,}["']?/i,
    confidence: 0.8,
    pushScan: false
  },
  {
    id: "genericSecret",
    label: "a password assignment",
    pattern: /\b(password|passwd|pwd)\s*[:=]\s*["']?[^\s"']{8,}["']?/i,
    confidence: 0.8,
    pushScan: false
  }
]);
var SECRET_CATEGORY_IDS = Object.freeze(
  SECRET_CATEGORIES.map((category) => category.id)
);
var PUSH_SCAN_CATEGORIES = Object.freeze(
  SECRET_CATEGORIES.filter((category) => category.pushScan)
);
var PUSH_SCAN_RULE_IDS = Object.freeze(
  PUSH_SCAN_CATEGORIES.map((category) => category.id)
);
function secretCategory(id) {
  return SECRET_CATEGORIES.find((category) => category.id === id);
}

// ../secret-scan/src/scan-line.ts
function scanLine(line, categories = PUSH_SCAN_CATEGORIES) {
  const matched = [];
  for (const category of categories) {
    if (category.pattern.test(line)) matched.push(category.id);
  }
  return matched;
}

// ../secret-scan/src/git/diff-parser.ts
var COMMIT_MARKER = "\0SGCOMMIT ";
var COMMIT_FORMAT = "%x00SGCOMMIT %H %P";
var NORMAL_HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
var COMBINED_HUNK = /^(@{3,}) ((?:-\d+(?:,\d+)? )+)\+\d+(?:,(\d+))? @{3,}/;
var HEX_SHA2 = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
var DiffParseError = class extends Error {
};
var DiffParser = class {
  constructor(handlers) {
    this.handlers = handlers;
  }
  handlers;
  hunk = null;
  /** Whether a hunk is still open, so the output so far is incomplete. */
  get inHunk() {
    return this.hunk !== null;
  }
  line(text) {
    if (this.hunk) {
      this.hunkLine(text);
      return;
    }
    if (text.startsWith(COMMIT_MARKER)) {
      const words = text.slice(COMMIT_MARKER.length).split(" ");
      const [sha, ...parents] = words.filter((word) => word !== "");
      if (!sha || !HEX_SHA2.test(sha) || !parents.every((p) => HEX_SHA2.test(p)))
        throw new DiffParseError("unreadable commit line");
      this.handlers.commit(sha, parents);
      return;
    }
    if (text.startsWith("diff --git ") || text.startsWith("diff --cc ")) {
      this.handlers.file(null);
      return;
    }
    if (text.startsWith("+++ ")) {
      this.handlers.file(postImagePath(text.slice(4)));
      return;
    }
    if (text.startsWith("@@")) {
      this.hunk = parseHunkHeader(text);
      if (this.hunk.result === 0 && this.hunk.parents.every((n) => n === 0))
        this.hunk = null;
    }
  }
  hunkLine(text) {
    const hunk = this.hunk;
    if (text.startsWith("\\")) return;
    const columns = hunk.parents.length;
    if (text.length < columns)
      throw new DiffParseError("hunk line shorter than its prefix");
    const prefix = text.slice(0, columns);
    let removed = false;
    let addedToAll = true;
    for (const mark of prefix) {
      if (mark === "-") removed = true;
      else if (mark !== "+" && mark !== " ")
        throw new DiffParseError("unexpected hunk line prefix");
      if (mark !== "+") addedToAll = false;
    }
    if (removed) {
      for (let column = 0; column < columns; column++) {
        if (prefix[column] === "-") hunk.parents[column]--;
      }
    } else {
      hunk.result--;
      for (let column = 0; column < columns; column++) {
        if (prefix[column] === " ") hunk.parents[column]--;
      }
      if (addedToAll) this.handlers.added(text.slice(columns));
    }
    if (hunk.result < 0 || hunk.parents.some((n) => n < 0))
      throw new DiffParseError("hunk longer than its header says");
    if (hunk.result === 0 && hunk.parents.every((n) => n === 0))
      this.hunk = null;
  }
};
function count(value) {
  return value === void 0 ? 1 : Number.parseInt(value, 10);
}
function parseHunkHeader(text) {
  const normal = NORMAL_HUNK.exec(text);
  if (normal) {
    return { parents: [count(normal[1])], result: count(normal[2]) };
  }
  const combined = COMBINED_HUNK.exec(text);
  if (combined) {
    const columns = combined[1].length - 1;
    const parents = combined[2].trim().split(" ").map((range) => count(range.split(",")[1]));
    if (parents.length !== columns)
      throw new DiffParseError(
        "combined hunk header with a wrong parent count"
      );
    return { parents, result: count(combined[3]) };
  }
  throw new DiffParseError("unreadable hunk header");
}
function postImagePath(line) {
  const field = line.endsWith("	") ? line.slice(0, -1) : line;
  if (field === "/dev/null") return null;
  const path = field.startsWith('"') ? unquoteC(field) : field;
  if (!path.startsWith("b/"))
    throw new DiffParseError("post-image path without the b/ prefix");
  return path.slice(2);
}
var C_ESCAPES = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  "\\": 92
};
function unquoteC(quoted) {
  if (!quoted.startsWith('"') || !quoted.endsWith('"') || quoted.length < 2)
    throw new DiffParseError("unbalanced quoted path");
  const body = quoted.slice(1, -1);
  const encoder = new TextEncoder();
  const bytes = [];
  let runStart = 0;
  const flushRun = (end) => {
    if (end > runStart)
      bytes.push(...encoder.encode(body.slice(runStart, end)));
  };
  let index = 0;
  while (index < body.length) {
    if (body[index] !== "\\") {
      index++;
      continue;
    }
    flushRun(index);
    const next = body[index + 1];
    if (next === void 0) throw new DiffParseError("dangling escape");
    if (Object.hasOwn(C_ESCAPES, next)) {
      bytes.push(C_ESCAPES[next]);
      index += 2;
    } else if (/^[0-3][0-7]{2}$/.test(body.slice(index + 1, index + 4))) {
      bytes.push(Number.parseInt(body.slice(index + 1, index + 4), 8));
      index += 4;
    } else {
      throw new DiffParseError("unknown escape in a quoted path");
    }
    runStart = index;
  }
  flushRun(body.length);
  return new TextDecoder().decode(new Uint8Array(bytes));
}

// ../secret-scan/src/git/scan-commits.ts
var LOG_ARGS = [
  "log",
  "--no-walk=unsorted",
  "--stdin",
  `--format=${COMMIT_FORMAT}`,
  "--root",
  "--cc",
  "-U0",
  "--inter-hunk-context=0",
  "-M",
  "--text",
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--no-relative",
  "--submodule=short",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--no-notes",
  "--no-show-signature"
];
async function scanCommits(input) {
  const categories = input.categories ?? PUSH_SCAN_CATEGORIES;
  const shallow = input.shallowBoundary ?? /* @__PURE__ */ new Set();
  const results = /* @__PURE__ */ new Map();
  const toRead = [];
  const seenToRead = /* @__PURE__ */ new Set();
  for (const sha of input.shas) {
    if (shallow.has(sha)) results.set(sha, notScanned(sha, "shallow_boundary"));
    else if (!seenToRead.has(sha)) {
      seenToRead.add(sha);
      toRead.push(sha);
    }
  }
  if (toRead.length === 0) return inInputOrder(input.shas, results);
  const expected = new Set(toRead);
  const state = {
    current: null,
    addedBytesTotal: 0,
    unexpected: false,
    sizeExceeded: false
  };
  const closeFile = (commit) => {
    const file = commit.file;
    commit.file = null;
    if (!file || file.path === null) return;
    if (file.binary) {
      commit.binaryFilesSkipped++;
      return;
    }
    for (const ruleId of file.rules) {
      const key = `${ruleId}\0${file.path}`;
      if (!commit.findings.has(key)) {
        commit.findings.set(key, { ruleId, path: file.path });
      }
    }
  };
  const finish = (commit) => {
    closeFile(commit);
    const all = [...commit.findings.values()];
    const kept = all.slice(0, input.limits.maxFindingsPerCommit);
    results.set(commit.sha, {
      commitSha: commit.sha,
      // A finding past the limit still makes the commit a match.
      outcome: all.length > 0 ? "findings" : "clean",
      findings: kept,
      findingsTruncated: all.length - kept.length,
      counts: {
        files: commit.files,
        addedLines: commit.addedLines,
        addedBytes: commit.addedBytes,
        binaryFilesSkipped: commit.binaryFilesSkipped
      }
    });
  };
  const handlers = {
    commit(sha) {
      if (state.current) finish(state.current);
      if (!expected.has(sha) || results.has(sha)) {
        state.unexpected = true;
        state.current = null;
        return;
      }
      state.current = {
        sha,
        files: 0,
        addedLines: 0,
        addedBytes: 0,
        binaryFilesSkipped: 0,
        findings: /* @__PURE__ */ new Map(),
        file: null
      };
    },
    file(path) {
      const current = state.current;
      if (!current) return;
      closeFile(current);
      current.file = { path, binary: false, rules: /* @__PURE__ */ new Set() };
      if (path !== null) current.files++;
    },
    added(text) {
      const current = state.current;
      if (!current) return;
      const bytes = Buffer.byteLength(text) + 1;
      current.addedLines++;
      current.addedBytes += bytes;
      state.addedBytesTotal += bytes;
      if (state.addedBytesTotal > input.limits.maxAddedBytes) {
        state.sizeExceeded = true;
        return;
      }
      const file = current.file;
      if (!file || file.path === null || file.binary) return;
      if (text.includes("\0")) {
        file.binary = true;
        file.rules.clear();
        return;
      }
      for (const ruleId of scanLine(text, categories)) file.rules.add(ruleId);
    }
  };
  const parser = new DiffParser(handlers);
  const outcome = await streamGitLines(
    LOG_ARGS,
    {
      cwd: input.cwd,
      env: input.env,
      deadline: input.deadline,
      input: `${toRead.join("\n")}
`,
      maxLineBytes: input.limits.maxAddedBytes
    },
    (line) => {
      try {
        parser.line(line);
      } catch (error) {
        if (error instanceof DiffParseError) return "git_error";
        throw error;
      }
      if (state.unexpected) return "git_error";
      if (state.sizeExceeded) return "size_limit";
      return void 0;
    }
  );
  if (outcome.ok && state.current && !parser.inHunk) {
    finish(state.current);
    state.current = null;
  }
  const reason = outcome.ok ? "git_error" : outcome.failure;
  const inProgress = state.current;
  if (inProgress && (reason === "size_limit" || reason === "time_limit") && (inProgress.findings.size > 0 || inProgress.file !== null && inProgress.file.path !== null && !inProgress.file.binary && inProgress.file.rules.size > 0)) {
    finish(inProgress);
  }
  for (const sha of toRead) {
    if (results.has(sha)) continue;
    const counts = inProgress?.sha === sha ? countsOf(inProgress) : void 0;
    results.set(sha, notScanned(sha, reason, counts));
  }
  return inInputOrder(input.shas, results);
}
function inInputOrder(shas, results) {
  return shas.map((sha) => results.get(sha) ?? notScanned(sha, "git_error"));
}
function countsOf(commit) {
  return {
    files: commit.files,
    addedLines: commit.addedLines,
    addedBytes: commit.addedBytes,
    binaryFilesSkipped: commit.binaryFilesSkipped
  };
}

// ../secret-scan/src/git/index.ts
async function scanPush(input) {
  const limits = { ...DEFAULT_SCAN_LIMITS, ...input.limits };
  const deadline = Date.now() + limits.timeMs;
  const outgoing = await listOutgoingCommits({
    cwd: input.cwd,
    args: input.args,
    env: input.env,
    deadline,
    maxCommits: limits.maxCommits
  });
  if (outgoing.kind === "nothing") return outgoing;
  if (outgoing.kind === "error") {
    return { kind: "not_listed", failure: outgoing.failure };
  }
  const commits = await scanCommits({
    cwd: input.cwd,
    shas: outgoing.shas,
    env: input.env,
    deadline,
    limits,
    shallowBoundary: outgoing.shallowBoundary
  });
  return { kind: "scanned", commits, commitsOmitted: outgoing.omitted };
}

// src/lib/push-secret-scan.ts
import { randomUUID as randomUUID3 } from "node:crypto";
import {
  closeSync as closeSync3,
  mkdirSync as mkdirSync7,
  openSync as openSync3,
  readFileSync as readFileSync12,
  readdirSync as readdirSync5,
  renameSync as renameSync4,
  unlinkSync as unlinkSync3,
  writeSync as writeSync2
} from "node:fs";
import { join as join15 } from "node:path";

// ../secret-scan/src/pattern-set.ts
var SECRET_SCAN_PATTERN_SET_ID = "spellguard-secrets";
var SECRET_SCAN_PATTERN_SET = Object.freeze({
  id: SECRET_SCAN_PATTERN_SET_ID,
  version: 1,
  digest: "ad555fbb1eae7b5035c3710747888594748673502c939ea83df8b1f57fdacacf"
});
var KNOWN_SECRET_SCAN_PATTERN_SETS = Object.freeze([
  Object.freeze({
    version: 1,
    digest: SECRET_SCAN_PATTERN_SET.digest
  })
]);

// src/lib/push-secret-scan.ts
var SWITCH_TIMEOUT_MS = 2e3;
var REPORT_TIMEOUT_MS = 1500;
var SPOOL_FLUSH_MAX = 50;
var SPOOL_FLUSH_BUDGET_MS = 1e3;
var SPOOL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var SWITCH_STORE_MAX = 500;
var REPORT_COMMITS_MAX = 100;
var REPORT_PATH_MAX = 4096;
var MESSAGE_FINDINGS_MAX = 10;
var SWITCH_FILE = "secret-scan-switch.json";
var SPOOL_DIR = "secret-scan-outbox";
function pushRepository(remoteUrl) {
  const parsed = parseGitRemote(remoteUrl);
  if (!parsed) return null;
  return { host: parsed.host, name: parsed.path };
}
function repositoryKey(repo) {
  return `${repo.host}/${repo.name}`;
}
function client(deps, signal) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  return createManagementClient({
    baseUrl: deps.baseUrl,
    agentId: deps.agentId,
    agentSecret: deps.agentSecret,
    retry: false,
    fetchImpl: (input, init) => fetchImpl(input, { ...init, signal })
  });
}
function writePrivateFile(path, content) {
  const tmp = `${path}.${randomUUID3()}.tmp`;
  const fd = openSync3(tmp, "wx", 384);
  try {
    try {
      writeSync2(fd, content, 0, "utf-8");
    } finally {
      closeSync3(fd);
    }
    renameSync4(tmp, path);
  } catch (error) {
    removeQuietly(tmp);
    throw error;
  }
}
function switchStoreKey(deps, repo) {
  return `${deps.baseUrl}|${deps.agentId}|${repositoryKey(repo)}`;
}
function readSwitchStore(dir) {
  try {
    const parsed = JSON.parse(readFileSync12(join15(dir, SWITCH_FILE), "utf8"));
    return parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {};
  } catch {
    return {};
  }
}
function storeSwitchAnswers(dir, answers, now) {
  if (answers.length === 0) return;
  try {
    mkdirSync7(dir, { recursive: true, mode: 448 });
    const entries = readSwitchStore(dir);
    for (const { key, scan } of answers) {
      entries[key] = { scan, at: new Date(now).toISOString() };
    }
    const kept = Object.entries(entries).sort(([, a], [, b]) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0).slice(0, SWITCH_STORE_MAX);
    writePrivateFile(
      join15(dir, SWITCH_FILE),
      `${JSON.stringify({ version: 1, entries: Object.fromEntries(kept) })}
`
    );
  } catch {
  }
}
async function askSwitch(deps, repo) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SWITCH_TIMEOUT_MS);
  try {
    const { data, error } = await client(deps, controller.signal).GET(
      "/observations/commit-secret-scan/switch",
      { params: { query: { repo: repo.name, host: repo.host } } }
    );
    if (error || typeof data?.scan !== "boolean") return null;
    return data.scan;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function readSwitches(deps, repos) {
  const dir = deps.configDir ?? defaultConfigDir();
  const now = deps.now?.() ?? Date.now();
  const answers = await Promise.all(repos.map((repo) => askSwitch(deps, repo)));
  const stored = readSwitchStore(dir);
  const out = /* @__PURE__ */ new Map();
  const fresh = [];
  repos.forEach((repo, index) => {
    const key = switchStoreKey(deps, repo);
    const answer = answers[index];
    if (answer !== null) {
      fresh.push({ key, scan: answer });
      out.set(repositoryKey(repo), answer);
    } else {
      out.set(repositoryKey(repo), stored[key]?.scan === true);
    }
  });
  storeSwitchAnswers(dir, fresh, now);
  return out;
}
function reportBody(input) {
  return {
    kind: "commit_secret_scan",
    ...input.host === "gitlab.com" ? { host: input.host } : {},
    repo_full_name: input.repoFullName,
    pattern_set: {
      id: SECRET_SCAN_PATTERN_SET.id,
      version: SECRET_SCAN_PATTERN_SET.version,
      digest: SECRET_SCAN_PATTERN_SET.digest
    },
    push_blocked: input.pushBlocked,
    commits: input.commits.map((commit) => {
      const named = commit.findings.filter(
        (f) => f.path.length <= REPORT_PATH_MAX
      );
      const truncated = commit.findingsTruncated + commit.findings.length - named.length;
      return {
        commit_sha: commit.commitSha,
        outcome: commit.outcome,
        ...commit.reason ? { reason: commit.reason } : {},
        ...named.length > 0 ? {
          findings: named.map((f) => ({
            rule_id: f.ruleId,
            path: f.path
          }))
        } : {},
        ...truncated > 0 ? { findings_truncated: truncated } : {},
        counts: {
          files: commit.counts.files,
          added_lines: commit.counts.addedLines,
          added_bytes: commit.counts.addedBytes,
          binary_files_skipped: commit.counts.binaryFilesSkipped
        },
        scanned_at: input.scannedAt.toISOString()
      };
    })
  };
}
async function sendOutboxReport(deps, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const api = client(deps, controller.signal);
    const { error, response } = body.kind === "push_blocked" ? await api.POST("/observations/push-blocked", { body }) : await api.POST("/observations/commit-secret-scan", { body });
    if (!error) return "sent";
    const status = response.status;
    if (status === 429 || status >= 500) return "retry";
    return "drop";
  } catch {
    return "retry";
  } finally {
    clearTimeout(timer);
  }
}
function spoolOutboxReport(deps, body) {
  try {
    const dir = join15(deps.configDir ?? defaultConfigDir(), SPOOL_DIR);
    mkdirSync7(dir, { recursive: true, mode: 448 });
    const entry = {
      version: 1,
      kind: body.kind,
      base_url: deps.baseUrl,
      agent_id: deps.agentId,
      created_at: new Date(deps.now?.() ?? Date.now()).toISOString(),
      body
    };
    writePrivateFile(
      join15(dir, `${randomUUID3()}.json`),
      `${JSON.stringify(entry)}
`
    );
  } catch {
  }
}
async function deliverOutboxReport(deps, body) {
  const outcome = await sendOutboxReport(deps, body, REPORT_TIMEOUT_MS);
  if (outcome === "retry") spoolOutboxReport(deps, body);
  return outcome;
}
async function deliverReport(deps, body) {
  return deliverOutboxReport(deps, body);
}
function removeQuietly(path) {
  try {
    unlinkSync3(path);
  } catch {
  }
}
function parseSpooledBody(entry) {
  const body = entry.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const declared = entry.kind;
  if (declared !== void 0 && declared !== "commit_secret_scan" && declared !== "push_blocked") {
    return null;
  }
  const kind = declared ?? "commit_secret_scan";
  if (body.kind !== kind) return null;
  return body;
}
async function flushReportOutbox(deps) {
  const result = { sent: 0, kept: 0, dropped: 0 };
  const dir = join15(deps.configDir ?? defaultConfigDir(), SPOOL_DIR);
  let names;
  try {
    names = readdirSync5(dir).filter((name) => name.endsWith(".json"));
  } catch {
    return result;
  }
  const started = deps.now?.() ?? Date.now();
  const deadline = started + SPOOL_FLUSH_BUDGET_MS;
  let attempts = 0;
  for (const name of names.sort()) {
    const path = join15(dir, name);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync12(path, "utf8"));
    } catch {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    const entry = parsed;
    const created = typeof entry.created_at === "string" ? Date.parse(entry.created_at) : Number.NaN;
    if (entry.version !== 1 || !Number.isFinite(created) || started - created > SPOOL_MAX_AGE_MS) {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    if (entry.base_url !== deps.baseUrl || entry.agent_id !== deps.agentId) {
      result.kept += 1;
      continue;
    }
    const body = parseSpooledBody(entry);
    if (body === null) {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    const left = deadline - (deps.now?.() ?? Date.now());
    if (attempts >= SPOOL_FLUSH_MAX || left <= 0) {
      result.kept += 1;
      continue;
    }
    attempts += 1;
    const outcome = await sendOutboxReport(deps, body, left);
    if (outcome === "retry") {
      result.kept += 1;
      continue;
    }
    removeQuietly(path);
    if (outcome === "sent") result.sent += 1;
    else result.dropped += 1;
  }
  return result;
}
function shownPath(path) {
  return path.replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: escaping them is the point
    /[\u0000-\u001f\u007f`]/g,
    (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`
  );
}
function describeFinding(f) {
  const commit = `in commit ${f.sha.slice(0, 12)}`;
  if (f.ruleId === null) return `a secret pattern ${commit}`;
  const label = secretCategory(f.ruleId)?.label ?? "a secret";
  const where = f.path === null ? "" : ` in \`${shownPath(f.path)}\``;
  return `the pattern for ${label}, rule \`${f.ruleId}\`,${where} ${commit}`;
}
function listedMatches(commits) {
  const matches = [];
  let unlisted = 0;
  for (const commit of commits) {
    if (commit.outcome !== "findings") continue;
    for (const f of commit.findings) {
      matches.push({ ruleId: f.ruleId, path: f.path, sha: commit.commitSha });
    }
    unlisted += commit.findingsTruncated;
    if (commit.findings.length === 0) {
      matches.push({ ruleId: null, path: null, sha: commit.commitSha });
      unlisted = Math.max(0, unlisted - 1);
    }
  }
  const shown = matches.slice(0, MESSAGE_FINDINGS_MAX).map(describeFinding);
  return { shown, more: matches.length - shown.length + unlisted };
}
function blockMessage(commits) {
  const { shown, more } = listedMatches(commits);
  const tail = more > 0 ? `; and ${more} more` : "";
  return [
    "Spellguard blocked this push.",
    `Its secret scan matched ${shown.join("; ")}${tail}.`,
    "Spellguard does not show the matched text.",
    "Remove the value from the commit that added it: amend that commit, or squash this branch's unpushed commits into one that does not contain it.",
    "A later commit that deletes it is not enough, because each commit is scanned on its own.",
    "If the value is a real credential, treat it as exposed and rotate it.",
    "If it is a test value, build it at run time instead of writing it as a literal.",
    "Then push again, with git push as a command of its own."
  ].join(" ");
}
function unscannableMessage(why) {
  return why === "commits_change_first" ? [
    "Spellguard blocked this push.",
    "Its secret scan reads the commits a push sends before the command runs, so it cannot scan commits that this command makes or changes before it pushes.",
    "Run the git commands that make or change commits first, then run git push as a command of its own."
  ].join(" ") : [
    "Spellguard blocked this push.",
    "Its secret scan could not tell from the command which directory the push runs in, so it cannot list the commits the push sends.",
    "Run git push as a command of its own, from the repository's directory or with git -C and the repository's absolute path."
  ].join(" ");
}
var OUTCOME_PRIORITY = {
  not_scanned: 0,
  clean: 1,
  findings: 2
};
function mergeCommitScanResult(existing, incoming, maxFindingsPerCommit) {
  const existingRank = OUTCOME_PRIORITY[existing.outcome];
  const incomingRank = OUTCOME_PRIORITY[incoming.outcome];
  if (incomingRank > existingRank) return incoming;
  if (incomingRank < existingRank || existing.outcome !== "findings") {
    return existing;
  }
  const merged = /* @__PURE__ */ new Map();
  for (const f of [...existing.findings, ...incoming.findings]) {
    const key = `${f.ruleId}\0${f.path}`;
    if (!merged.has(key)) merged.set(key, f);
  }
  const all = [...merged.values()];
  const kept = all.slice(0, maxFindingsPerCommit);
  return {
    ...existing,
    findings: kept,
    findingsTruncated: all.length - kept.length + Math.max(existing.findingsTruncated, incoming.findingsTruncated)
  };
}
async function runPushSecretScan(targets, deps) {
  const named = targets.map((target) => ({ target, repo: pushRepository(target.remoteUrl) })).filter(
    (entry) => entry.repo !== null && (entry.repo.host === "github.com" || entry.repo.host === "gitlab.com")
  );
  const distinct = [
    ...new Map(named.map((entry) => [repositoryKey(entry.repo), entry.repo]))
  ].map(([, repo]) => repo);
  const switches = distinct.length > 0 ? await readSwitches(deps, distinct) : /* @__PURE__ */ new Map();
  const limits = { ...DEFAULT_SCAN_LIMITS, ...deps.limits };
  const now = () => deps.now?.() ?? Date.now();
  const deadline = now() + limits.timeMs;
  const scanned = [];
  const scannedTargets = [];
  let unscannable;
  for (const { target, repo } of named) {
    if (switches.get(repositoryKey(repo)) !== true) continue;
    if (target.unscannable || target.cwd === null) {
      unscannable ??= target.unscannable ?? "directory_unknown";
      continue;
    }
    const scan = await scanPush({
      cwd: target.cwd,
      args: target.args,
      env: deps.env ?? process.env,
      limits: { ...limits, timeMs: Math.max(1, deadline - now()) }
    });
    if (scan.kind === "scanned" && scan.commits.length > 0) {
      scanned.push({ repo, commits: scan.commits });
      scannedTargets.push({
        target,
        commitShas: scan.commits.map((c) => c.commitSha),
        commitsOmitted: scan.commitsOmitted,
        hasFindings: scan.commits.some((c) => c.outcome === "findings")
      });
    }
  }
  const byRepo = /* @__PURE__ */ new Map();
  for (const entry of scanned) {
    const key = repositoryKey(entry.repo);
    const kept = byRepo.get(key) ?? { repo: entry.repo, commits: [] };
    const indexBySha = new Map(
      kept.commits.map((c, index) => [c.commitSha, index])
    );
    for (const commit of entry.commits) {
      const existingIndex = indexBySha.get(commit.commitSha);
      if (existingIndex === void 0) {
        indexBySha.set(commit.commitSha, kept.commits.length);
        kept.commits.push(commit);
      } else {
        kept.commits[existingIndex] = mergeCommitScanResult(
          kept.commits[existingIndex],
          commit,
          limits.maxFindingsPerCommit
        );
      }
    }
    byRepo.set(key, kept);
  }
  const all = [...byRepo.values()].flatMap((entry) => entry.commits);
  const scannedAt = new Date(now());
  const verdict = all.some(
    (commit) => commit.outcome === "findings"
  ) ? { decision: "block", message: blockMessage(all) } : unscannable ? { decision: "block", message: unscannableMessage(unscannable) } : { decision: "allow" };
  return {
    verdict,
    scannedTargets,
    async report(pushBlocked) {
      const bodies = [];
      for (const entry of byRepo.values()) {
        for (let at = 0; at < entry.commits.length; at += REPORT_COMMITS_MAX) {
          bodies.push(
            reportBody({
              host: entry.repo.host,
              repoFullName: entry.repo.name,
              pushBlocked,
              commits: entry.commits.slice(at, at + REPORT_COMMITS_MAX),
              scannedAt
            })
          );
        }
      }
      await Promise.all(bodies.map((body) => deliverReport(deps, body)));
    }
  };
}

// src/lib/push-blocked-report.ts
var BLOCKED_DEDUPE_FILE = "push-blocked-sent.json";
var BLOCKED_DEDUPE_WINDOW_MS = 10 * 60 * 1e3;
var BLOCKED_DEDUPE_MAX = 200;
var BLOCKED_REPORT_MAX_COMMITS = 100;
var LOCAL_GIT_BUDGET_MS = 1500;
var LOWER_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
var HEX64 = /^[0-9a-f]{64}$/;
var REPO_NAME = /^[a-z0-9._-]+\/[a-z0-9._-]+$/;
function newReportSalt() {
  return randomBytes(32).toString("hex");
}
function saltedBranchDigest(salt, branch) {
  if (!HEX64.test(salt)) throw new Error("salt must be 64 lowercase hex");
  return createHmac("sha256", Buffer.from(salt, "hex")).update(`branch
${branch}`, "utf8").digest("hex");
}
var LONG_OPTIONS2 = [
  "--all",
  "--branches",
  "--prune",
  "--no-prune",
  "--mirror",
  "--dry-run",
  "--no-dry-run",
  "--porcelain",
  "--delete",
  "--no-delete",
  "--tags",
  "--no-tags",
  "--follow-tags",
  "--no-follow-tags",
  "--signed",
  "--no-signed",
  "--atomic",
  "--no-atomic",
  "--push-option",
  "--no-push-option",
  "--receive-pack",
  "--exec",
  "--force",
  "--no-force",
  "--force-with-lease",
  "--no-force-with-lease",
  "--force-if-includes",
  "--no-force-if-includes",
  "--repo",
  "--set-upstream",
  "--no-set-upstream",
  "--thin",
  "--no-thin",
  "--quiet",
  "--verbose",
  "--progress",
  "--no-progress",
  "--recurse-submodules",
  "--no-recurse-submodules",
  "--verify",
  "--no-verify",
  "--ipv4",
  "--ipv6"
];
var LONG_WITH_SEPARATE_VALUE2 = /* @__PURE__ */ new Set([
  "--push-option",
  "--receive-pack",
  "--exec",
  "--repo"
]);
function resolveLongOption(written) {
  if (LONG_OPTIONS2.includes(written)) return written;
  const matches = LONG_OPTIONS2.filter((opt) => opt.startsWith(written));
  return matches.length === 1 ? matches[0] : void 0;
}
function shortClusterTakesNext(word) {
  const letters = word.slice(1);
  for (let at = 0; at < letters.length; at += 1) {
    if (letters[at] === "o") return at === letters.length - 1;
  }
  return false;
}
function pushPositionals(args) {
  const positionals = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (word === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!word.startsWith("-") || word === "-") {
      positionals.push(word);
      continue;
    }
    if (word.startsWith("--")) {
      const eq = word.indexOf("=");
      if (eq < 0) {
        const resolved = resolveLongOption(word);
        if (resolved && LONG_WITH_SEPARATE_VALUE2.has(resolved)) i += 1;
      }
    } else if (shortClusterTakesNext(word)) {
      i += 1;
    }
  }
  return positionals;
}
function normalizeBranchDestination(raw, currentBranch) {
  if (raw === "" || raw === "HEAD" || raw === "@") return currentBranch;
  if (raw.startsWith("refs/heads/")) {
    const name = raw.slice("refs/heads/".length);
    return name.length > 0 ? name : null;
  }
  if (raw.startsWith("refs/")) return null;
  if (LOWER_SHA.test(raw.toLowerCase())) return null;
  return raw;
}
function destinationBranch(args, ctx) {
  const parsed = parsePushArgs(args);
  if (parsed.mirror || parsed.allBranches || parsed.tags || parsed.deleteRefs || parsed.dryRun || parsed.unreadable !== void 0) {
    return null;
  }
  const refspecs = pushPositionals(args).slice(1);
  if (refspecs.length === 0) {
    if (ctx.isMirrorRemote || ctx.hasCustomPushRefspec || ctx.pushDefault === "matching" || ctx.pushDefault === "nothing") {
      return null;
    }
    return ctx.currentBranch;
  }
  if (refspecs.length !== 1) return null;
  const word = refspecs[0];
  if (word === "tag" || word.startsWith("^") || word.includes("*")) return null;
  const stripped = word.startsWith("+") ? word.slice(1) : word;
  if (stripped === "" || stripped === ":") return null;
  const colon = stripped.lastIndexOf(":");
  if (colon >= 0) {
    const src = stripped.slice(0, colon);
    const dst = stripped.slice(colon + 1);
    if (src === "" || dst === "") return null;
    return normalizeBranchDestination(dst, ctx.currentBranch);
  }
  return normalizeBranchDestination(stripped, ctx.currentBranch);
}
function runLocalGit(args, cwd, env, timeoutMs) {
  return new Promise((resolve7) => {
    if (timeoutMs <= 0) {
      resolve7({ ok: false });
      return;
    }
    execFile(
      "git",
      scannerGitArgs(args),
      {
        cwd,
        env: scannerGitEnv(env),
        encoding: "utf8",
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024
      },
      (err, stdout) => {
        if (err) resolve7({ ok: false });
        else resolve7({ ok: true, stdout });
      }
    );
  });
}
function parseGitConfigForRemote(raw, parsed, currentBranch) {
  const values = /* @__PURE__ */ new Map();
  const remotes = /* @__PURE__ */ new Set();
  const remoteByUrl = /* @__PURE__ */ new Map();
  const remotesWithPushRefspec = /* @__PURE__ */ new Set();
  const mirrorRemotes = /* @__PURE__ */ new Set();
  for (const entry of raw.split("\0")) {
    if (entry === "") continue;
    const nl = entry.indexOf("\n");
    const key = nl < 0 ? entry : entry.slice(0, nl);
    const val = nl < 0 ? "" : entry.slice(nl + 1);
    values.set(key, val);
    if (!key.startsWith("remote.")) continue;
    const dot = key.lastIndexOf(".");
    if (dot <= "remote.".length) continue;
    const name = key.slice("remote.".length, dot);
    const variable = key.slice(dot + 1);
    remotes.add(name);
    if (variable === "url" || variable === "pushurl")
      remoteByUrl.set(val, name);
    if (variable === "push") remotesWithPushRefspec.add(name);
    if (variable === "mirror") {
      if (val.toLowerCase() === "true") mirrorRemotes.add(name);
      else mirrorRemotes.delete(name);
    }
  }
  const remote = resolveRemoteName(
    parsed,
    currentBranch,
    values,
    remotes,
    remoteByUrl
  );
  return {
    currentBranch,
    pushDefault: values.get("push.default") ?? "simple",
    hasCustomPushRefspec: remote !== null && remotesWithPushRefspec.has(remote),
    isMirrorRemote: remote !== null && mirrorRemotes.has(remote)
  };
}
function resolveRemoteName(parsed, currentBranch, values, remotes, remoteByUrl) {
  if (parsed.repository !== void 0) {
    if (remotes.has(parsed.repository)) return parsed.repository;
    return remoteByUrl.get(parsed.repository) ?? null;
  }
  const chosen = (currentBranch !== null ? values.get(`branch.${currentBranch}.pushremote`) : void 0) ?? values.get("remote.pushdefault") ?? (currentBranch !== null ? values.get(`branch.${currentBranch}.remote`) : void 0) ?? "origin";
  return remotes.has(chosen) ? chosen : null;
}
async function resolveFirstSourceSha(cwd, parsed, env, deadline) {
  const first = parsed.sources.find((s) => s.kind === "expression");
  const candidates = first && first.kind === "expression" && !first.expression.startsWith("-") ? [first.expression, "HEAD"] : ["HEAD"];
  for (const expr of candidates) {
    const res = await runLocalGit(
      ["rev-parse", "--verify", "--end-of-options", `${expr}^{commit}`],
      cwd,
      env,
      deadline - Date.now()
    );
    if (!res.ok) continue;
    const sha = res.stdout.trim().toLowerCase();
    if (LOWER_SHA.test(sha)) return sha;
  }
  return null;
}
async function resolveBranchContext(cwd, parsed, env, deadline) {
  const remaining = deadline - Date.now();
  const [headRes, cfgRes] = await Promise.all([
    runLocalGit(["symbolic-ref", "-q", "HEAD"], cwd, env, remaining),
    runLocalGit(["config", "-z", "--list"], cwd, env, remaining)
  ]);
  const ref = headRes.ok ? headRes.stdout.trim() : "";
  const currentBranch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
  if (!cfgRes.ok) {
    return {
      currentBranch,
      pushDefault: "simple",
      hasCustomPushRefspec: false,
      isMirrorRemote: false
    };
  }
  return parseGitConfigForRemote(cfgRes.stdout, parsed, currentBranch);
}
function dedupeNewestFirst(shasOldestFirst) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (let i = shasOldestFirst.length - 1; i >= 0; i -= 1) {
    const sha = shasOldestFirst[i].toLowerCase();
    if (!LOWER_SHA.test(sha) || seen.has(sha)) continue;
    seen.add(sha);
    out.push(sha);
    if (out.length >= BLOCKED_REPORT_MAX_COMMITS) break;
  }
  return out;
}
async function resolveBlockedPush(target, opts = {}) {
  const deadline = Date.now() + (opts.budgetMs ?? LOCAL_GIT_BUDGET_MS);
  const parsed = parsePushArgs(target.args);
  if (opts.knownScan && opts.knownScan.commitShas.length > 0) {
    const commitShas = dedupeNewestFirst(opts.knownScan.commitShas);
    if (commitShas.length === 0) return null;
    const [headSha2, branchCtx2] = target.cwd !== null ? await Promise.all([
      resolveFirstSourceSha(target.cwd, parsed, opts.env, deadline),
      resolveBranchContext(target.cwd, parsed, opts.env, deadline)
    ]) : [null, null];
    return {
      headSha: headSha2 ?? commitShas[0],
      commitShas,
      commitsOutgoing: opts.knownScan.commitsOmitted ? null : opts.knownScan.commitShas.length,
      branch: branchCtx2 ? destinationBranch(target.args, branchCtx2) : null
    };
  }
  if (target.cwd === null) return null;
  const [headSha, branchCtx, outgoing] = await Promise.all([
    resolveFirstSourceSha(target.cwd, parsed, opts.env, deadline),
    resolveBranchContext(target.cwd, parsed, opts.env, deadline),
    listOutgoingCommits({
      cwd: target.cwd,
      args: target.args,
      env: opts.env,
      deadline,
      maxCommits: BLOCKED_REPORT_MAX_COMMITS
    })
  ]);
  const branch = destinationBranch(target.args, branchCtx);
  if (outgoing.kind === "commits" && outgoing.shas.length > 0) {
    const commitShas = dedupeNewestFirst(outgoing.shas);
    if (commitShas.length === 0) return null;
    return {
      headSha: headSha ?? commitShas[0],
      commitShas,
      commitsOutgoing: outgoing.omitted ? null : outgoing.shas.length,
      branch
    };
  }
  if (!headSha) return null;
  return {
    headSha,
    commitShas: [headSha],
    commitsOutgoing: outgoing.kind === "error" ? null : 0,
    branch
  };
}
function dedupeKey(deps, body) {
  const shas = [...body.push.commit_shas].sort().join(",");
  return `${deps.baseUrl}|${deps.agentId}|${body.repo_full_name}|${body.reason}|${shas}`;
}
function readDedupeStore(dir) {
  try {
    const parsed = JSON.parse(
      readFileSync13(join16(dir, BLOCKED_DEDUPE_FILE), "utf8")
    );
    return parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {};
  } catch {
    return {};
  }
}
function isRecentlySent(entries, key, now) {
  const ts = entries[key];
  if (typeof ts !== "string") return false;
  const at = Date.parse(ts);
  return Number.isFinite(at) && now - at < BLOCKED_DEDUPE_WINDOW_MS;
}
function recordDedupeKeys(dir, keys, now) {
  if (keys.length === 0) return;
  try {
    mkdirSync8(dir, { recursive: true, mode: 448 });
    const existing = readDedupeStore(dir);
    const nowIso = new Date(now).toISOString();
    for (const key of keys) existing[key] = nowIso;
    const kept = Object.entries(existing).filter(([, ts]) => {
      const at = Date.parse(ts);
      return Number.isFinite(at) && now - at < BLOCKED_DEDUPE_WINDOW_MS;
    }).sort(([, a], [, b]) => a < b ? 1 : a > b ? -1 : 0).slice(0, BLOCKED_DEDUPE_MAX);
    writePrivateFile(
      join16(dir, BLOCKED_DEDUPE_FILE),
      `${JSON.stringify({ version: 1, entries: Object.fromEntries(kept) })}
`
    );
  } catch {
  }
}
function githubRepoName(remoteUrl) {
  const canon = canonicalizeGitRemote(remoteUrl);
  if (!canon || canon.host !== "github.com") return null;
  const name = `${canon.owner}/${canon.repo}`.toLowerCase();
  return REPO_NAME.test(name) ? name : null;
}
async function reportBlockedPushes(input) {
  const counts = { sent: 0, spooled: 0, deduped: 0, skipped: 0 };
  if (input.items.length === 0) return counts;
  const dir = input.deps.configDir ?? defaultConfigDir();
  const now = input.deps.now?.() ?? Date.now();
  const blockedAt = new Date(now).toISOString();
  const existing = readDedupeStore(dir);
  const toSend = [];
  const seenKeys = /* @__PURE__ */ new Set();
  for (const item of input.items) {
    const repoFullName = githubRepoName(item.target.remoteUrl);
    if (!repoFullName) {
      counts.skipped += 1;
      continue;
    }
    const resolved = await resolveBlockedPush(item.target, {
      env: input.deps.env,
      knownScan: item.knownScan
    }).catch(() => null);
    if (!resolved) {
      counts.skipped += 1;
      continue;
    }
    const salt = newReportSalt();
    const branchDigest = resolved.branch !== null ? saltedBranchDigest(salt, resolved.branch) : null;
    const body = {
      kind: "push_blocked",
      repo_full_name: repoFullName,
      reason: item.reason,
      blocked_at: blockedAt,
      plugin: input.plugin,
      salt,
      branch_digest: branchDigest,
      push: {
        head_sha: resolved.headSha,
        commit_shas: resolved.commitShas,
        commits_outgoing: resolved.commitsOutgoing
      }
    };
    const key = dedupeKey(input.deps, body);
    if (seenKeys.has(key) || isRecentlySent(existing, key, now)) {
      counts.deduped += 1;
      continue;
    }
    seenKeys.add(key);
    toSend.push({ key, body });
  }
  const deliveredKeys = [];
  await Promise.all(
    toSend.map(async ({ key, body }) => {
      const outcome = await deliverOutboxReport(input.deps, body);
      deliveredKeys.push(key);
      if (outcome === "sent") counts.sent += 1;
      else if (outcome === "retry") counts.spooled += 1;
      else counts.skipped += 1;
    })
  );
  recordDedupeKeys(dir, deliveredKeys, now);
  return counts;
}

// src/hooks/pre-tool-use-observation.ts
function detectGitOperation(toolName, args) {
  if (!isShellCommandTool(toolName)) return null;
  const cmd = args.join(" ");
  const op = detectGitOp(cmd);
  if (op === "push") return "push";
  if (op === "checkout_new_branch" || op === "switch_new_branch")
    return "branch_create";
  if (detectGhPrCreate(cmd)) return "pr_open";
  return null;
}
function unattributedMessage(input) {
  const parts = [
    "Spellguard could not work out which GitHub repository this command writes to, so it cannot check the credential for that repository."
  ];
  if (input.githubTargetReason) {
    parts.push(
      `Spellguard could not attribute it because ${input.githubTargetReason}.`
    );
  }
  parts.push(
    "Re-run the GitHub step as its own command, naming the target explicitly \u2014 for example `git -C /absolute/path/to/worktree push origin <branch>` or `gh pr create --repo OWNER/REPO` \u2014 and keep the intended repository unchanged.",
    "This is NOT a credential failure: credential checks still apply, and nothing needs repairing or re-authorizing."
  );
  return parts.join(" ");
}
function credentialDecision(input) {
  const state = input.githubCredentialState ?? (input.localCredentialAvailable === false ? "unavailable" : void 0);
  if (state === void 0 || state === "available" || state === "expired") {
    return null;
  }
  if (state === "unattributed") {
    return { decision: "block", message: unattributedMessage(input) };
  }
  return {
    decision: "block",
    message: "Spellguard credential unavailable for this GitHub target. Mutation is blocked until a matching credential is available."
  };
}
var EXECUTION_DIRECTORY_MISSING_MESSAGE = "Spellguard cannot tell where this shell command writes: the host did not say which directory the shell command runs in, or (in PowerShell) the command changes location or git environment in a way Spellguard does not follow. The session directory is not a reliable GitHub target. Run the push as its own command and name its target: git -C /absolute/worktree push ... or gh pr create --repo OWNER/REPO. Keep the intended repository unchanged. Credential checks still apply; do not repair credentials based on this message.";
function resolveRemoteUrl(input) {
  if (input.remoteUrl) return input.remoteUrl;
  return process.env.SPELLGUARD_CURRENT_REMOTE ?? null;
}
var STATUS_PROBE_TIMEOUT_MS = 5e3;
async function probeStatus(args) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATUS_PROBE_TIMEOUT_MS);
  try {
    const api = createManagementClient({
      baseUrl: args.baseUrl,
      agentId: args.agentId,
      agentSecret: args.agentSecret,
      fetchImpl: (input, init) => args.fetchImpl(input, { ...init, signal: controller.signal })
    });
    const { data, error, response } = await api.GET(
      "/credentials/github/status",
      { params: { query: { scoped_token_id: args.scopedTokenId } } }
    );
    if (isAgentGoneStatus(response?.status)) {
      return { decision: "block", reason: "agent_not_recognized" };
    }
    if (error) return { decision: "allow" };
    if (data?.status === "revoked") {
      return { decision: "block", reason: "credential_revoked" };
    }
    return { decision: "allow" };
  } catch {
    return { decision: "allow" };
  } finally {
    clearTimeout(timer);
  }
}
function credentialBlockedItems(input, pushes) {
  const fallbackState = input.githubCredentialState ?? (input.localCredentialAvailable === false ? "unavailable" : void 0);
  if (fallbackState === "unattributed") return [];
  const items = [];
  for (const target of pushes) {
    if (input.localConfigRevoked) {
      items.push({ target, reason: "revoked_on_machine" });
      continue;
    }
    const state = target.credentialState ?? fallbackState;
    if (state === "absent") {
      items.push({ target, reason: "credential_absent" });
    } else if (state === "unavailable") {
      items.push({ target, reason: "credential_unavailable" });
    }
  }
  return items;
}
async function emitPreToolUseObservation(input) {
  const op = detectGitOperation(input.toolName, input.toolArgs);
  if (!op) return null;
  const remoteUrl = resolveRemoteUrl(input);
  if (!remoteUrl) return null;
  const canon = canonicalizeGitRemote(remoteUrl);
  if (!canon || canon.isSsh) return null;
  const queue = input.queue ?? new ObservationQueue({ capacity: 100 });
  const baseUrl = input.spellguardBaseUrl ?? input.endpoint.replace(/\/v1\/observations\/?$/, "");
  return observeGitOperation(
    {
      operationType: op,
      remoteUrl,
      agentId: input.agentId,
      scopedTokenId: input.scopedTokenId,
      clientSessionId: input.clientSessionId
    },
    {
      spellguardBaseUrl: baseUrl,
      agentId: input.agentId,
      agentSecret: input.agentSecret,
      queue
    }
  );
}
async function runPreToolUse(input) {
  if (isHostShellTool(input.toolName, input.toolArgs)) {
    markBashCommandStart({
      rootDir: input.editsRootDir ?? join17(homedir5(), ".spellguard"),
      key: input.toolUseId || input.clientSessionId,
      nowMs: Date.now()
    });
  }
  if (input.unreadableShellCommand) {
    return { decision: "block", message: input.unreadableShellCommand };
  }
  const op = detectGitOperation(input.toolName, input.toolArgs);
  const unreadable = op === null && isShellCommandTool(input.toolName) && detectGitOp(input.toolArgs.join(" ")) === "unparseable";
  if (unreadable) return credentialDecision(input) ?? { decision: "skip" };
  if (!op) return { decision: "skip" };
  if (input.githubTargetContext === "execution-directory-missing") {
    return { decision: "block", message: EXECUTION_DIRECTORY_MISSING_MESSAGE };
  }
  const baseUrl = input.spellguardBaseUrl ?? input.endpoint.replace(/\/v1\/observations\/?$/, "");
  const fetchImpl = input.statusFetchImpl ?? fetch;
  const pushes = input.githubPushes ?? [];
  const scanDeps = {
    baseUrl,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetchImpl,
    configDir: input.secretScanConfigDir,
    limits: input.secretScanLimits,
    env: input.secretScanEnv
  };
  const credential = credentialDecision(input);
  if (credential) {
    const items = credentialBlockedItems(input, pushes);
    if (items.length > 0) {
      await Promise.all([
        reportBlockedPushes({
          items,
          plugin: currentHookHost().framework,
          deps: scanDeps
        }).catch(() => null),
        flushReportOutbox(scanDeps).catch(() => null)
      ]);
    }
    return credential;
  }
  const flushing = pushes.length > 0 ? flushReportOutbox(scanDeps).catch(() => null) : Promise.resolve(null);
  const scanning = pushes.length > 0 ? runPushSecretScan(pushes, scanDeps).catch(() => null) : Promise.resolve(null);
  const verdict = await probeStatus({
    baseUrl,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    scopedTokenId: input.scopedTokenId,
    fetchImpl
  });
  const scan = await scanning;
  if (verdict.decision === "block") {
    const knownByTarget = new Map(
      (scan?.scannedTargets ?? []).map((entry) => [entry.target, entry])
    );
    const blockedReports = pushes.length > 0 ? reportBlockedPushes({
      items: pushes.map((target) => ({
        target,
        reason: verdict.reason,
        knownScan: knownByTarget.get(target)
      })),
      plugin: currentHookHost().framework,
      deps: scanDeps
    }).catch(() => null) : Promise.resolve(null);
    await Promise.all([scan?.report(true), blockedReports, flushing]);
    return {
      decision: "block",
      message: "Spellguard credential revoked. Run /spellguard-setup to re-authorize."
    };
  }
  if (scan?.verdict.decision === "block") {
    const matched = scan.scannedTargets.filter((entry) => entry.hasFindings);
    const blockedReports = matched.length > 0 ? reportBlockedPushes({
      items: matched.map((entry) => ({
        target: entry.target,
        reason: "secret_scan_match",
        knownScan: entry
      })),
      plugin: currentHookHost().framework,
      deps: scanDeps
    }).catch(() => null) : Promise.resolve(null);
    await Promise.all([scan.report(true), blockedReports, flushing]);
    return { decision: "block", message: scan.verdict.message };
  }
  const [observation] = await Promise.all([
    emitPreToolUseObservation(input),
    scan?.report(false),
    flushing
  ]);
  return { decision: "allow", observation };
}
var runPreToolUseObservation = emitPreToolUseObservation;
var runPreToolUseHook = runPreToolUse;

// src/monitors/credential-monitor.ts
import { homedir as homedir6 } from "node:os";
import { join as join18 } from "node:path";
function defaultScopeCachePath2() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join18(
    xdg ?? join18(homedir6(), ".config"),
    "spellguard",
    "observation-scope.json"
  );
}
function defaultAllowlistPath2() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join18(
    xdg ?? join18(homedir6(), ".config"),
    "spellguard",
    "observation.yaml"
  );
}
async function runMonitorTick(deps = {}) {
  const result = readConfig();
  if (!result.config) return { status: "unknown", scopeRefreshed: false };
  if (result.config.revoked)
    return { status: "revoked", scopeRefreshed: false };
  if (!result.config.scopedTokenId) {
    return { status: "unknown", scopeRefreshed: false };
  }
  const scopedTokenIdValue = result.config.scopedTokenId;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const baseUrl = result.config.spellguardBaseUrl;
  const agentId = result.config.agentId;
  const agentSecret = result.config.agentSecret;
  const envFilePath = deps.envFilePath ?? process.env.CLAUDE_ENV_FILE ?? "";
  const scopeCachePath = deps.scopeCachePath ?? defaultScopeCachePath2();
  const scopedToken = result.config.scopedToken;
  const api = createManagementClient({
    baseUrl,
    agentId,
    agentSecret,
    fetchImpl
  });
  const { data: statusData, error: statusError } = await api.GET(
    "/credentials/github/status",
    {
      params: { query: { scoped_token_id: scopedTokenIdValue } },
      headers: scopedToken ? { "X-Spellguard-Scoped-Token": scopedToken } : void 0
    }
  );
  if (statusError) return { status: "unknown", scopeRefreshed: false };
  const credStatus = statusData.status;
  if (credStatus === "revoked") {
    markConfigRevoked();
    if (envFilePath) clearGitConfigEnv(envFilePath);
    renderMessage({
      level: "error",
      message: "Spellguard: credential revoked; subsequent git operations will fail until you re-run `/spellguard-setup` or restart Claude Code."
    });
  }
  const scopeRefreshed = await maybeRefreshScopeCache({
    baseUrl,
    agentId,
    agentSecret,
    fetchImpl,
    scopedTokenId: scopedTokenIdValue,
    scopeCachePath,
    allowlistPath: deps.allowlistPath ?? defaultAllowlistPath2()
  });
  return { status: credStatus, scopeRefreshed };
}
async function maybeRefreshScopeCache(opts) {
  const cache = readScopeCache(opts.scopeCachePath);
  if (!shouldRefreshCache(cache)) return false;
  const api = createManagementClient({
    baseUrl: opts.baseUrl,
    agentId: opts.agentId,
    agentSecret: opts.agentSecret,
    fetchImpl: opts.fetchImpl
  });
  const { data: scopeData, error: scopeError } = await api.GET(
    "/credentials/github/scope",
    { params: { query: { scoped_token_id: opts.scopedTokenId } } }
  );
  if (scopeError) return false;
  writeScopeCache(opts.scopeCachePath, {
    serverScope: scopeData.server_scope,
    refreshedAt: Date.now()
  });
  try {
    const { allowlist } = loadUserAllowlist(opts.allowlistPath);
    await api.PUT("/credentials/github/scope-ack", {
      body: { user_allowlist: allowlist }
    });
  } catch {
  }
  return true;
}

// src/skills/spellguard-setup.ts
import { randomBytes as randomBytes2 } from "node:crypto";
import { createInterface } from "node:readline";

// ../coding-agent-core/src/lib/probe-identity.ts
async function probeAgentIdentity(opts) {
  try {
    const api = createManagementClient({
      baseUrl: opts.baseUrl,
      agentId: opts.agentId,
      agentSecret: opts.agentSecret,
      fetchImpl: opts.fetchImpl
    });
    const { error, response } = await api.GET("/credentials/github/status", {
      params: { query: { scoped_token_id: opts.scopedTokenId ?? "" } }
    });
    if (!error) return "ok";
    const status = response?.status;
    if (opts.scopedTokenId) {
      return isAgentGoneStatus(status) ? "gone" : "transient";
    }
    return status === 401 ? "gone" : "transient";
  } catch {
    return "transient";
  }
}

// src/lib/sqlite-self-install.ts
import { spawn as spawn3 } from "node:child_process";
import { accessSync as accessSync2, constants as fsConstants3, mkdirSync as mkdirSync9 } from "node:fs";
import { dirname as dirname10, resolve as resolve6 } from "node:path";
import { fileURLToPath as fileURLToPath5 } from "node:url";

// ../coding-agent-core/src/lib/sqlite-backend.ts
import { createRequire } from "node:module";
var localRequire = typeof __require === "function" ? __require : createRequire(import.meta.url);
function suppressSqliteExperimentalWarning() {
  const original = process.emitWarning;
  process.emitWarning = ((warning, ...rest) => {
    const optsOrType = rest[0];
    const type = typeof optsOrType === "object" && optsOrType !== null ? optsOrType.type : optsOrType;
    const name = typeof warning === "object" ? warning?.name : void 0;
    const message = typeof warning === "string" ? warning : warning?.message ?? "";
    const isSqliteExperimental = type === "ExperimentalWarning" || name === "ExperimentalWarning" || typeof message === "string" && message.includes("SQLite is an experimental");
    if (isSqliteExperimental) return;
    return original.call(process, warning, ...rest);
  });
  return () => {
    process.emitWarning = original;
  };
}
function namedParamsIn(sql) {
  const names = /* @__PURE__ */ new Set();
  const re = /[@:$]([A-Za-z_][A-Za-z0-9_]*)/g;
  let m = re.exec(sql);
  while (m !== null) {
    names.add(m[1]);
    m = re.exec(sql);
  }
  return names;
}
function pickKnownParams(params, known) {
  if (!params) return params;
  const out = {};
  for (const key of Object.keys(params)) {
    const bare = key.replace(/^[@:$]/, "");
    if (known.has(bare)) out[bare] = params[key];
  }
  return out;
}
function adaptNodeSqlite(DatabaseSync) {
  return {
    kind: "node:sqlite",
    open(dbPath) {
      const db = new DatabaseSync(dbPath);
      const wrapStatement = (sql) => {
        const stmt = db.prepare(sql);
        const known = namedParamsIn(sql);
        return {
          run(params) {
            return stmt.run(pickKnownParams(params, known) ?? {});
          },
          get(params) {
            return stmt.get(pickKnownParams(params, known) ?? {});
          },
          all(params) {
            return stmt.all(pickKnownParams(params, known) ?? {});
          }
        };
      };
      return {
        exec(sql) {
          db.exec(sql);
        },
        prepare: wrapStatement,
        pragma(directive) {
          db.exec(`PRAGMA ${directive}`);
        },
        close() {
          db.close();
        }
      };
    }
  };
}
function adaptBetterSqlite3(Database) {
  return {
    kind: "better-sqlite3",
    open(dbPath) {
      const db = new Database(dbPath);
      const wrapStatement = (sql) => {
        const stmt = db.prepare(sql);
        const known = namedParamsIn(sql);
        return {
          // better-sqlite3 ignores extra keys already, but we sanitize too so
          // both backends receive the exact same bind object.
          run(params) {
            const p = pickKnownParams(params, known);
            return p ? stmt.run(p) : stmt.run();
          },
          get(params) {
            const p = pickKnownParams(params, known);
            return p ? stmt.get(p) : stmt.get();
          },
          all(params) {
            const p = pickKnownParams(params, known);
            return p ? stmt.all(p) : stmt.all();
          }
        };
      };
      return {
        exec(sql) {
          db.exec(sql);
        },
        prepare: wrapStatement,
        pragma(directive) {
          db.pragma(directive);
        },
        close() {
          db.close();
        }
      };
    }
  };
}
function tryNodeSqlite() {
  const restore = suppressSqliteExperimentalWarning();
  try {
    const mod = localRequire("node:sqlite");
    if (!mod?.DatabaseSync) return null;
    const backend = adaptNodeSqlite(mod.DatabaseSync);
    const probe = backend.open(":memory:");
    probe.exec("CREATE TABLE __probe (x); DROP TABLE __probe;");
    probe.close();
    return backend;
  } catch {
    return null;
  } finally {
    restore();
  }
}
function tryBetterSqlite3() {
  try {
    const Database = localRequire("better-sqlite3");
    return adaptBetterSqlite3(Database);
  } catch {
    return null;
  }
}
var cachedBackend;
function loadSqliteBackend() {
  if (cachedBackend !== void 0) return cachedBackend;
  cachedBackend = tryNodeSqlite() ?? tryBetterSqlite3() ?? null;
  return cachedBackend;
}
function hasUsableSqliteBackend() {
  return loadSqliteBackend() !== null;
}

// src/lib/sqlite-self-install.ts
var SELF_INSTALL_PACKAGES = [
  "better-sqlite3@^12",
  "bindings@^1",
  "file-uri-to-path@^1"
];
function resolvePluginRoot(overrideDir) {
  if (overrideDir) return overrideDir;
  const here = dirname10(fileURLToPath5(import.meta.url));
  return resolve6(here, "..", "..");
}
function isWritable(dir) {
  try {
    accessSync2(dir, fsConstants3.W_OK);
    return true;
  } catch {
    return false;
  }
}
async function ensureSqliteBackend(opts = {}) {
  const hasBackend = opts.hasBackend ?? hasUsableSqliteBackend;
  if (hasBackend()) return { status: "already" };
  const pluginRoot = resolvePluginRoot(opts.pluginRoot);
  try {
    mkdirSync9(resolve6(pluginRoot, "node_modules"), { recursive: true });
  } catch (err) {
    return {
      status: "skipped",
      installDir: pluginRoot,
      reason: `plugin directory is not writable (${err.message})`
    };
  }
  if (!isWritable(pluginRoot)) {
    return {
      status: "skipped",
      installDir: pluginRoot,
      reason: "plugin directory is not writable"
    };
  }
  const runInstall = opts.runInstall ?? defaultNpmInstall;
  let installOutcome;
  try {
    installOutcome = await runInstall({
      cwd: pluginRoot,
      packages: SELF_INSTALL_PACKAGES
    });
  } catch (err) {
    return {
      status: "failed",
      installDir: pluginRoot,
      reason: `npm install could not run (${err.message}); is npm on PATH?`
    };
  }
  if (installOutcome.code !== 0) {
    return {
      status: "failed",
      installDir: pluginRoot,
      reason: `npm install exited ${installOutcome.code}${installOutcome.stderr ? `: ${installOutcome.stderr.trim()}` : ""}`
    };
  }
  const hasAfter = opts.hasBackendAfter ?? hasUsableSqliteBackend;
  if (!hasAfter()) {
    return {
      status: "failed",
      installDir: pluginRoot,
      reason: "better-sqlite3 installed but did not load (no prebuilt binary for this platform/arch?)"
    };
  }
  return { status: "installed", installDir: pluginRoot };
}
function defaultNpmInstall(args) {
  return new Promise((resolveP, rejectP) => {
    const child = spawn3(
      "npm",
      [
        "install",
        "--no-save",
        "--no-audit",
        "--no-fund",
        "--prefer-offline",
        ...args.packages
      ],
      {
        cwd: args.cwd,
        // Inherit stdout so prebuild-install progress is visible; capture
        // stderr so we can surface a concise reason on failure.
        stdio: ["ignore", "inherit", "pipe"],
        env: process.env
      }
    );
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", rejectP);
    child.on("close", (code) => resolveP({ code: code ?? 1, stderr }));
  });
}

// src/skills/spellguard-setup.ts
var DEFAULT_SPELLGUARD_BASE = (() => { const v = process.env.SPELLGUARD_BASE_URL; if (!v) throw new Error('SPELLGUARD_BASE_URL is not set. Set it to your Spellguard console URL, e.g. export SPELLGUARD_BASE_URL=https://your-spellguard-console.example.com'); return v; })();
async function pollChannelToken(apiBaseUrl, nonce, opts = {}) {
  const pollIntervalMs = opts.pollIntervalMs ?? 2e3;
  const maxAttempts = opts.maxAttempts ?? 300;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = apiBaseUrl.replace(/\/$/, "");
  const url = `${base}/v1/bootstrap/channel-token/${encodeURIComponent(nonce)}`;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (opts.signal?.aborted) throw new Error("aborted");
    const res = await fetchImpl(url).catch(() => null);
    if (res?.ok) {
      const body = await res.json();
      if (body.channelToken && body.userId && body.orgId && body.agentName) {
        return {
          channelToken: body.channelToken,
          userId: body.userId,
          orgId: body.orgId,
          agentName: body.agentName,
          reason: body.reason,
          agentId: body.agentId
        };
      }
    } else if (res && res.status !== 404) {
      let errText = "";
      try {
        errText = await res.text();
      } catch {
      }
      throw new Error(
        `channel-token poll failed: ${res.status}${errText ? ` ${errText}` : ""}`
      );
    }
    if (attempt < maxAttempts - 1) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }
  throw new Error(
    "Channel token not minted within 10 minutes \u2014 user may not have visited /setup in their browser or submitted the agent name form."
  );
}
function generateNonce() {
  return randomBytes2(32).toString("base64url");
}
var initiatingFramework = syncFramework;
async function registerInitiatingFramework(baseUrl, nonce, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = baseUrl.replace(/\/$/, "");
  try {
    await fetchImpl(`${base}/v1/bootstrap/register-framework`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nonce, framework: initiatingFramework() })
    });
  } catch {
  }
}
function dashboardUrl(baseUrl, nonce) {
  return `${baseUrl.replace(/\/$/, "")}/setup?bootstrap=${encodeURIComponent(nonce)}`;
}
async function promptExistingConfigChoice(opts) {
  const question = [
    "Spellguard: an existing credential is present. Choose an action:",
    "  1) Print current identity and exit",
    "  2) Provision an additional agent (the server keeps the existing agent; the credential stored on THIS machine is replaced)",
    "  3) Re-authorize (re-binds the same agent identity; only the secret rotates)",
    "Enter 1, 2, or 3: "
  ].join("\n");
  if (!opts.promptFn && !process.stdin.isTTY) {
    renderMessage({
      level: "warn",
      message: "Spellguard: an existing credential is present and no interactive terminal is available. Printing the current identity. To act on it non-interactively, re-run with --choice reauthorize | additional | print, or use /spellguard-reset to disconnect this machine."
    });
    return "print_identity";
  }
  const ask = opts.promptFn ? opts.promptFn : (q) => {
    const rl = createInterface({
      input: opts.input ?? process.stdin,
      output: opts.output ?? process.stdout
    });
    return new Promise((resolve7) => {
      rl.question(q, (answer) => {
        rl.close();
        resolve7(answer);
      });
    });
  };
  for (let i = 0; i < 3; i++) {
    const raw = (await ask(question)).trim();
    if (raw === "1") return "print_identity";
    if (raw === "2") return "provision_additional";
    if (raw === "3") return "reauthorize";
    renderMessage({
      level: "warn",
      message: `Spellguard: unrecognized choice "${raw}". Enter 1, 2, or 3.`
    });
  }
  renderMessage({
    level: "warn",
    message: 'Spellguard: no valid choice after 3 attempts. Defaulting to "print identity and exit".'
  });
  return "print_identity";
}
function extractBootstrapIdentity(frame) {
  const rawCreds = frame.credentials;
  if (!Array.isArray(rawCreds)) {
    return {
      ok: false,
      reason: "malformed_credentials_array",
      message: "Spellguard: bootstrap frame was malformed (missing credentials array). Re-run /spellguard-setup."
    };
  }
  if (!frame.agent_secret) {
    return {
      ok: false,
      reason: "missing_agent_secret",
      message: "Spellguard: server bootstrap response missing agent_secret \u2014 out-of-date server version. Please upgrade the server and re-run /spellguard-setup."
    };
  }
  const ghMaybe = rawCreds.find(
    (c) => typeof c === "object" && c !== null && c.provider === "github"
  );
  const pd = ghMaybe?.provider_data;
  const ghWellFormed = ghMaybe?.scoped_token && pd && typeof pd.git_author_name === "string" && pd.git_author_name.length > 0 && typeof pd.git_author_email === "string" && pd.git_author_email.length > 0;
  return {
    ok: true,
    agentSecret: frame.agent_secret,
    ...ghWellFormed ? { ghCred: ghMaybe } : {}
  };
}
async function runSpellguardSetup(args = {}) {
  const baseUrl = args.baseUrl ?? DEFAULT_SPELLGUARD_BASE;
  const existing = readConfig();
  let reuseAgentId;
  let probeSaysGone = false;
  if (existing.config && !existing.config.revoked) {
    const probe = await probeAgentIdentity({
      baseUrl: existing.config.spellguardBaseUrl ?? baseUrl,
      agentId: existing.config.agentId,
      agentSecret: existing.config.agentSecret,
      scopedTokenId: existing.config.scopedTokenId,
      fetchImpl: args.fetchImpl
    });
    if (probe === "gone") {
      markConfigRevoked();
      renderMessage({
        level: "warn",
        message: "Spellguard: the stored agent is no longer recognized by the server (it was likely deleted or revoked in the dashboard). Starting fresh setup."
      });
      probeSaysGone = true;
    }
  }
  if (existing.config && !existing.config.revoked && !probeSaysGone) {
    const choice = args.existingConfigChoice ? await args.existingConfigChoice() : await promptExistingConfigChoice({});
    if (choice === "print_identity") {
      const lines = [
        "Spellguard: current identity:",
        `  agent=${existing.config.agentId}`,
        `  config_dir=${defaultConfigDir()}`
      ];
      if (existing.config.scopedTokenId) {
        lines.push(`  scoped_token_id=${existing.config.scopedTokenId}`);
      }
      if (existing.config.expiresAt) {
        lines.push(`  expires_at=${existing.config.expiresAt}`);
      }
      if (existing.config.scopeSummary) {
        lines.push(
          `  scope=${describeGithubCredentialScope(existing.config.scopeSummary)}`
        );
      } else {
        lines.push(
          "  github=not connected (complete the dashboard GitHub-App install to grant repo access)"
        );
      }
      lines.push(
        "No changes made. Re-run /spellguard-setup to choose a different action."
      );
      renderMessage({ level: "info", message: lines.join("\n") });
      return { ok: true, reason: "print_identity" };
    }
    if (choice === "provision_additional") {
      renderMessage({
        level: "info",
        message: "Spellguard: provisioning an additional agent \u2014 choose a unique agent name in the browser form. Note: the local credential on this machine will be replaced by the new one at the end of the flow."
      });
    } else {
      reuseAgentId = existing.config.agentId;
      renderMessage({
        level: "info",
        message: `Spellguard: re-authorizing \u2014 the same agent identity (agent=${existing.config.agentId}) is re-used and only the secret rotates (the server defers rotation until after issuance, so a mid-flow failure does not strand the old secret).`
      });
    }
  }
  if (existing.config?.revoked) {
    const cause = existing.config.revokedMessage ? `Spellguard: ${existing.config.revokedMessage}` : "Spellguard: this machine's Spellguard credential was revoked.";
    renderMessage({
      level: "warn",
      message: `${cause}

Re-running setup to RECONNECT this machine. In the browser, choose "Select an existing agent" to re-attach to your existing agent \u2014 it keeps the agent's history and restores its GitHub connection automatically. Only choose "Create a new agent" if you intend to provision a brand-new, separate agent.`
    });
  }
  let agentId = args.agentIdOverride ?? reuseAgentId ?? crypto.randomUUID();
  const nonce = generateNonce();
  await registerInitiatingFramework(baseUrl, nonce, {
    ...args.fetchImpl ? { fetchImpl: args.fetchImpl } : {}
  });
  const url = dashboardUrl(baseUrl, nonce);
  renderMessage({
    level: "info",
    message: `Spellguard: open this URL in your browser to complete setup:
  ${url}

Waiting up to 10 minutes for browser approval and agent name\u2026`
  });
  const start = Date.now();
  const intervalMs = args.intervalMs ?? 3e4;
  const interval = setInterval(() => {
    const elapsedSec = Math.floor((Date.now() - start) / 1e3);
    const m = Math.floor(elapsedSec / 60);
    const s = elapsedSec % 60;
    renderMessage({
      level: "info",
      message: `Spellguard: still waiting for browser approval (${m}m ${s}s elapsed of 10m).`
    });
    args.onProgress?.(elapsedSec);
  }, intervalMs);
  let channelToken;
  let orgId;
  let agentName;
  let statementOfReason;
  let isReattach = false;
  try {
    const polled = await pollChannelToken(baseUrl, nonce, {
      fetchImpl: args.fetchImpl,
      pollIntervalMs: args.pollIntervalMs,
      maxAttempts: args.pollMaxAttempts
    });
    channelToken = polled.channelToken;
    orgId = polled.orgId;
    agentName = polled.agentName;
    statementOfReason = polled.reason;
    if (polled.agentId) {
      agentId = polled.agentId;
      isReattach = true;
    }
  } catch (e) {
    clearInterval(interval);
    renderMessage({
      level: "error",
      message: `Spellguard: bootstrap timed out waiting for browser approval (${e.message}). Re-run /spellguard-setup to try again.`
    });
    return { ok: false, reason: e.message };
  }
  const result = await awaitBootstrapViaClient({
    apiBaseUrl: baseUrl,
    agentId,
    nonce,
    channelToken,
    orgId,
    agentName,
    statementOfReason,
    WebSocketImpl: args.WebSocketImpl,
    expectReBootstrap: isReattach
  });
  clearInterval(interval);
  if (!result.ok) {
    renderMessage({ level: "error", message: result.message });
    return { ok: false, reason: result.reason };
  }
  const { frame } = result;
  const extracted = extractBootstrapIdentity(frame);
  if (!extracted.ok) {
    renderMessage({ level: "error", message: extracted.message });
    return { ok: false, reason: extracted.reason };
  }
  const { agentSecret, ghCred } = extracted;
  const resolvedAgentId = frame.agent_id ?? agentId;
  const writtenConfig = {
    agentId: resolvedAgentId,
    agentSecret,
    agentName: frame.agent_name,
    spellguardBaseUrl: baseUrl,
    revoked: false,
    // Persist the bootstrap-frame seq + known_credentials projection
    // so the daemon's first connect can send a real Resume frame. Without
    // this, the daemon sends Resume{0, []}, the server's divergence check
    // fires on every cold start, and any frame pushed between bootstrap
    // and daemon attach is lost without these fields.
    lastServerSeq: frame.seq,
    knownCredentials: ghCred ? [
      {
        provider: ghCred.provider,
        scoped_token_id: ghCred.scoped_token_id ?? ghCred.credential_id
      }
    ] : [],
    // Legacy-server fallthrough: bundle the GitHub fields when the frame
    // happens to carry them.
    ...ghCred ? {
      scopedToken: ghCred.scoped_token,
      scopedTokenId: ghCred.scoped_token_id ?? ghCred.credential_id,
      expiresAt: ghCred.expires_at,
      scopeSummary: ghCred.scope_summary,
      gitAuthorName: ghCred.provider_data.git_author_name,
      gitAuthorEmail: ghCred.provider_data.git_author_email
    } : {}
  };
  try {
    (args.stopDaemons ?? stopLocalDaemons)({
      configDir: args.daemonConfigDir
    });
  } catch {
  }
  writeConfig(writtenConfig);
  const managed = (args.isManagedBox ?? isManagedBox)();
  const daemonResult = managed ? { daemon: "skipped", reason: "managed_box" } : ensureCredentialDaemonRunning({
    config: writtenConfig,
    cwd: process.cwd(),
    envFilePath: hostEnvFile(),
    spawnDaemon: args.spawnDaemon,
    configDir: args.daemonConfigDir
  });
  await ensureAttributionBackend();
  if (ghCred) {
    const lines = [`Spellguard: agent provisioned (agent=${agentId}).`];
    const authorName = ghCred.provider_data.git_author_name;
    const authorEmail = ghCred.provider_data.git_author_email;
    if (authorName && authorEmail) {
      lines.push(
        `  Commits will be authored as: ${authorName} <${authorEmail}>`
      );
    }
    lines.push(
      "  Restart your Claude Code session for credentials to take effect."
    );
    renderMessage({ level: "info", message: lines.join("\n") });
    return { ok: true, daemon: daemonResult, githubCredential: "bundled" };
  }
  const daemonLine = daemonResult.daemon === "spawned" ? "  The credential daemon is now running and listening for it." : daemonResult.daemon === "already-running" ? `  The credential daemon is already running (pid ${daemonResult.pid}) and listening for it.` : `  WARNING: the credential daemon could not be started (${daemonResult.reason}); restart your session so the SessionStart hook can start it.`;
  renderMessage({
    level: "info",
    message: [
      `Spellguard: agent provisioned (agent=${agentId}).`,
      "  Next: open the dashboard and connect GitHub on this agent to grant",
      "  repo access \u2014 the GitHub credential lands in your local config the",
      "  moment that completes.",
      daemonLine
    ].join("\n")
  });
  const waitMs = args.credentialWaitMs ?? DEFAULT_CREDENTIAL_WAIT_MS;
  let delivered = null;
  if (daemonResult.daemon !== "skipped" && waitMs > 0) {
    renderMessage({
      level: "info",
      message: `Spellguard: waiting up to ${Math.round(waitMs / 6e4)} minute(s) for the GitHub credential (Ctrl-C is safe \u2014 the daemon keeps listening)\u2026`
    });
    delivered = await waitForGithubCredential(
      waitMs,
      args.credentialPollIntervalMs ?? 2e3
    );
  }
  if (delivered?.scopeSummary) {
    const author = delivered.gitAuthorName && delivered.gitAuthorEmail ? ` Commits will be authored as: ${delivered.gitAuthorName} <${delivered.gitAuthorEmail}>.` : "";
    renderMessage({
      level: "info",
      message: `Spellguard: GitHub credential received \u2014 scope=${describeGithubCredentialScope(delivered.scopeSummary)}.${author}
  Git-credential protection for this session finishes wiring at the next session start (restart or /clear).`
    });
    return { ok: true, daemon: daemonResult, githubCredential: "delivered" };
  }
  renderMessage({
    level: "info",
    message: [
      "Spellguard: GitHub credential not delivered yet \u2014 that is fine. The",
      "  daemon keeps listening and writes it to your local config the moment",
      "  the dashboard GitHub-App install completes. Git-credential protection",
      "  for this session finishes wiring at the next session start (restart",
      "  or /clear); re-run /spellguard-setup any time to check status."
    ].join("\n")
  });
  return { ok: true, daemon: daemonResult, githubCredential: "pending" };
}
var DEFAULT_CREDENTIAL_WAIT_MS = 5 * 6e4;
async function waitForGithubCredential(timeoutMs, pollIntervalMs) {
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  let lastProgressAt = started;
  const delay = (ms) => new Promise((resolve7) => setTimeout(resolve7, ms));
  while (Date.now() < deadline) {
    const result = readConfig();
    if (result.config?.scopedToken) return result.config;
    if (Date.now() - lastProgressAt >= 3e4) {
      lastProgressAt = Date.now();
      const elapsedSec = Math.floor((Date.now() - started) / 1e3);
      renderMessage({
        level: "info",
        message: `Spellguard: still waiting for the GitHub credential (${Math.floor(elapsedSec / 60)}m ${elapsedSec % 60}s elapsed) \u2014 complete the dashboard "Connect GitHub" step.`
      });
    }
    await delay(pollIntervalMs);
  }
  return null;
}
async function ensureAttributionBackend(opts) {
  const ensure = opts?.ensure ?? ensureSqliteBackend;
  let result;
  try {
    result = await ensure();
  } catch (err) {
    renderMessage({
      level: "warn",
      message: `Spellguard: could not verify the code-attribution database backend (${err.message}). Fine-grained commit attribution will be degraded; it self-heals on Node 24+ or after a local clone + \`pnpm install\`.`
    });
    return;
  }
  if (result.status === "already") {
    return;
  }
  if (result.status === "installed") {
    renderMessage({
      level: "info",
      message: "Spellguard: installed the code-attribution database backend (better-sqlite3, prebuilt binary). Per-line commit attribution is enabled."
    });
    return;
  }
  renderMessage({
    level: "warn",
    message: `Spellguard: could not install the code-attribution database backend (${result.reason ?? "unknown reason"}). Fine-grained commit attribution will be degraded. To enable it: upgrade to Node 24+ (built-in SQLite), or clone the plugin repo and run \`pnpm install\` so the native backend is present.`
  });
}
async function awaitBootstrapViaClient(opts) {
  const timeoutMs = opts.timeoutMs ?? 10 * 60 * 1e3;
  return new Promise((resolve7) => {
    let settled = false;
    let client2 = null;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        client2?.close();
      } catch {
      }
      resolve7(result);
    };
    const timer = setTimeout(() => {
      settle({
        ok: false,
        reason: "bootstrap_timeout",
        message: "Spellguard: bootstrap timed out or channel unavailable (bootstrap_timeout). Re-run /spellguard-setup to try again."
      });
    }, timeoutMs);
    client2 = new AgentControlClient({
      apiBaseUrl: opts.apiBaseUrl,
      agentId: opts.agentId,
      credentials: () => ({
        mode: "nonce",
        nonce: opts.nonce,
        channelToken: opts.channelToken,
        orgId: opts.orgId,
        ...opts.agentName ? { agentName: opts.agentName } : {},
        ...opts.statementOfReason ? { statementOfReason: opts.statementOfReason } : {},
        // Record the correct agents.framework at creation (REQ-FI) instead of
        // the server's hardcoded default; plugin-sync reconciles to the same
        // canonical value on startup.
        framework: syncFramework(),
        // C10: on a select-existing reattach the server auto-delivers
        // re_bootstrap — do not send (and get rejected on) a bootstrap_request.
        ...opts.expectReBootstrap ? { expectReBootstrap: true } : {}
      }),
      onCredentialDelivered: (frame) => {
        if (frame.cause !== "bootstrap" && frame.cause !== "re_bootstrap") {
          return;
        }
        settle({
          ok: true,
          frame
        });
      },
      onSeqAdvanced: (_seq) => {
      },
      onFatalClose: (code, reason) => {
        let message;
        switch (code) {
          case AGENT_CONTROL_CLOSE_CODES.BOOTSTRAP_ERROR:
            message = `Spellguard bootstrap failed: ${reason || "unknown error"}. Re-run /spellguard-setup to try again.`;
            break;
          case AGENT_CONTROL_CLOSE_CODES.AUTH_FAILED:
            message = `Spellguard: authentication failed (${reason || "auth_failed"}); the nonce may already have been consumed by another session. Re-run /spellguard-setup.`;
            break;
          case AGENT_CONTROL_CLOSE_CODES.AGENT_OWNERSHIP:
            message = `Spellguard: agent ownership check failed (${reason || "agent_ownership"}). Confirm you're signed in to the correct organization and re-run /spellguard-setup.`;
            break;
          default:
            message = `Spellguard: bootstrap channel closed unexpectedly (code=${code}${reason ? `, reason=${reason}` : ""}). Re-run /spellguard-setup to try again.`;
        }
        settle({
          ok: false,
          reason: reason || String(code),
          message
        });
      },
      onError: (err) => {
        const msg = err.message ?? "";
        if (msg.includes("server:")) {
          settle({
            ok: false,
            reason: msg,
            message: buildServerErrorMessage(msg)
          });
          return;
        }
        renderMessage({
          level: "warn",
          message: `Spellguard: bootstrap channel error: ${msg}`
        });
      },
      ...opts.WebSocketImpl ? { WebSocketImpl: opts.WebSocketImpl } : {}
    });
    client2.start();
  });
}
function buildServerErrorMessage(errMsg) {
  const codeMatch = /server:\s*([^:]+):/.exec(errMsg);
  const code = codeMatch?.[1]?.trim() ?? "";
  if (code === "not_in_org") {
    return "Spellguard: you are not a member of any Spellguard organization. Ask your admin to invite you, then re-run /spellguard-setup.";
  }
  if (code === "nonce_expired") {
    return "Spellguard: bootstrap timed out (nonce expired). Re-run /spellguard-setup.";
  }
  if (code === "github_consent_declined") {
    return "Spellguard: GitHub authorization was declined. Re-run /spellguard-setup to retry.";
  }
  if (code === "sso_failure") {
    return "Spellguard: SSO failed mid-setup. Re-run /spellguard-setup.";
  }
  if (code === "session_mismatch") {
    return "Spellguard: the browser session that completed setup does not match the one that started it. Sign in to the Spellguard dashboard with the same account, then re-run /spellguard-setup.";
  }
  if (code === "membership_lost") {
    return "Spellguard: your organization membership was revoked during setup. Contact your organization admin, then re-run /spellguard-setup.";
  }
  if (code === "github_exchange_failed") {
    return "Spellguard: GitHub rejected the authorization code (likely transient). Re-run /spellguard-setup and complete the GitHub consent screen again.";
  }
  if (code === "github_identity_failed") {
    return "Spellguard: could not read your GitHub identity (GitHub /user call failed). Re-run /spellguard-setup; if this keeps happening, contact support.";
  }
  if (code === "validation_error") {
    return "Spellguard: the setup link was malformed or expired. Re-run /spellguard-setup to get a fresh link.";
  }
  return `Spellguard setup failed: ${errMsg}`;
}
export {
  ObservationQueue,
  WHITELIST_FIELDS,
  WHITELIST_TARGET_FIELDS,
  buildObservationEvent,
  canonicalizeGitRemote,
  detectGitOperation,
  emitOrQueue,
  emitPreToolUseObservation,
  flushQueue,
  isInEffectiveScope,
  loadUserAllowlist,
  observeGitOperation,
  runMonitorTick,
  runPreToolUse,
  runPreToolUseHook,
  runPreToolUseObservation,
  runSessionStart,
  runSpellguardSetup,
  syncFrameworkIdentity
};
