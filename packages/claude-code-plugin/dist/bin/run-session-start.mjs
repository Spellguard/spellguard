import {createRequire as __cr} from 'module'; const require = __cr(import.meta.url);
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __commonJS = (cb, mod) => function __require2() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// ../../node_modules/ws/lib/constants.js
var require_constants = __commonJS({
  "../../node_modules/ws/lib/constants.js"(exports, module) {
    "use strict";
    var BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments"];
    var hasBlob = typeof Blob !== "undefined";
    if (hasBlob) BINARY_TYPES.push("blob");
    module.exports = {
      BINARY_TYPES,
      CLOSE_TIMEOUT: 3e4,
      EMPTY_BUFFER: Buffer.alloc(0),
      GUID: "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
      hasBlob,
      kForOnEventAttribute: /* @__PURE__ */ Symbol("kIsForOnEventAttribute"),
      kListener: /* @__PURE__ */ Symbol("kListener"),
      kStatusCode: /* @__PURE__ */ Symbol("status-code"),
      kWebSocket: /* @__PURE__ */ Symbol("websocket"),
      NOOP: () => {
      }
    };
  }
});

// ../../node_modules/node-gyp-build/node-gyp-build.js
var require_node_gyp_build = __commonJS({
  "../../node_modules/node-gyp-build/node-gyp-build.js"(exports, module) {
    var fs = __require("fs");
    var path = __require("path");
    var os = __require("os");
    var runtimeRequire = typeof __webpack_require__ === "function" ? __non_webpack_require__ : __require;
    var vars = process.config && process.config.variables || {};
    var prebuildsOnly = !!process.env.PREBUILDS_ONLY;
    var abi = process.versions.modules;
    var runtime = isElectron() ? "electron" : isNwjs() ? "node-webkit" : "node";
    var arch = process.env.npm_config_arch || os.arch();
    var platform3 = process.env.npm_config_platform || os.platform();
    var libc = process.env.LIBC || (isAlpine(platform3) ? "musl" : "glibc");
    var armv = process.env.ARM_VERSION || (arch === "arm64" ? "8" : vars.arm_version) || "";
    var uv = (process.versions.uv || "").split(".")[0];
    module.exports = load;
    function load(dir) {
      return runtimeRequire(load.resolve(dir));
    }
    load.resolve = load.path = function(dir) {
      dir = path.resolve(dir || ".");
      try {
        var name = runtimeRequire(path.join(dir, "package.json")).name.toUpperCase().replace(/-/g, "_");
        if (process.env[name + "_PREBUILD"]) dir = process.env[name + "_PREBUILD"];
      } catch (err) {
      }
      if (!prebuildsOnly) {
        var release = getFirst(path.join(dir, "build/Release"), matchBuild);
        if (release) return release;
        var debug = getFirst(path.join(dir, "build/Debug"), matchBuild);
        if (debug) return debug;
      }
      var prebuild = resolve7(dir);
      if (prebuild) return prebuild;
      var nearby = resolve7(path.dirname(process.execPath));
      if (nearby) return nearby;
      var target = [
        "platform=" + platform3,
        "arch=" + arch,
        "runtime=" + runtime,
        "abi=" + abi,
        "uv=" + uv,
        armv ? "armv=" + armv : "",
        "libc=" + libc,
        "node=" + process.versions.node,
        process.versions.electron ? "electron=" + process.versions.electron : "",
        typeof __webpack_require__ === "function" ? "webpack=true" : ""
        // eslint-disable-line
      ].filter(Boolean).join(" ");
      throw new Error("No native build was found for " + target + "\n    loaded from: " + dir + "\n");
      function resolve7(dir2) {
        var tuples = readdirSync5(path.join(dir2, "prebuilds")).map(parseTuple);
        var tuple = tuples.filter(matchTuple(platform3, arch)).sort(compareTuples)[0];
        if (!tuple) return;
        var prebuilds = path.join(dir2, "prebuilds", tuple.name);
        var parsed = readdirSync5(prebuilds).map(parseTags);
        var candidates = parsed.filter(matchTags(runtime, abi));
        var winner = candidates.sort(compareTags(runtime))[0];
        if (winner) return path.join(prebuilds, winner.file);
      }
    };
    function readdirSync5(dir) {
      try {
        return fs.readdirSync(dir);
      } catch (err) {
        return [];
      }
    }
    function getFirst(dir, filter) {
      var files = readdirSync5(dir).filter(filter);
      return files[0] && path.join(dir, files[0]);
    }
    function matchBuild(name) {
      return /\.node$/.test(name);
    }
    function parseTuple(name) {
      var arr = name.split("-");
      if (arr.length !== 2) return;
      var platform4 = arr[0];
      var architectures = arr[1].split("+");
      if (!platform4) return;
      if (!architectures.length) return;
      if (!architectures.every(Boolean)) return;
      return { name, platform: platform4, architectures };
    }
    function matchTuple(platform4, arch2) {
      return function(tuple) {
        if (tuple == null) return false;
        if (tuple.platform !== platform4) return false;
        return tuple.architectures.includes(arch2);
      };
    }
    function compareTuples(a, b) {
      return a.architectures.length - b.architectures.length;
    }
    function parseTags(file) {
      var arr = file.split(".");
      var extension2 = arr.pop();
      var tags = { file, specificity: 0 };
      if (extension2 !== "node") return;
      for (var i = 0; i < arr.length; i++) {
        var tag = arr[i];
        if (tag === "node" || tag === "electron" || tag === "node-webkit") {
          tags.runtime = tag;
        } else if (tag === "napi") {
          tags.napi = true;
        } else if (tag.slice(0, 3) === "abi") {
          tags.abi = tag.slice(3);
        } else if (tag.slice(0, 2) === "uv") {
          tags.uv = tag.slice(2);
        } else if (tag.slice(0, 4) === "armv") {
          tags.armv = tag.slice(4);
        } else if (tag === "glibc" || tag === "musl") {
          tags.libc = tag;
        } else {
          continue;
        }
        tags.specificity++;
      }
      return tags;
    }
    function matchTags(runtime2, abi2) {
      return function(tags) {
        if (tags == null) return false;
        if (tags.runtime && tags.runtime !== runtime2 && !runtimeAgnostic(tags)) return false;
        if (tags.abi && tags.abi !== abi2 && !tags.napi) return false;
        if (tags.uv && tags.uv !== uv) return false;
        if (tags.armv && tags.armv !== armv) return false;
        if (tags.libc && tags.libc !== libc) return false;
        return true;
      };
    }
    function runtimeAgnostic(tags) {
      return tags.runtime === "node" && tags.napi;
    }
    function compareTags(runtime2) {
      return function(a, b) {
        if (a.runtime !== b.runtime) {
          return a.runtime === runtime2 ? -1 : 1;
        } else if (a.abi !== b.abi) {
          return a.abi ? -1 : 1;
        } else if (a.specificity !== b.specificity) {
          return a.specificity > b.specificity ? -1 : 1;
        } else {
          return 0;
        }
      };
    }
    function isNwjs() {
      return !!(process.versions && process.versions.nw);
    }
    function isElectron() {
      if (process.versions && process.versions.electron) return true;
      if (process.env.ELECTRON_RUN_AS_NODE) return true;
      return typeof window !== "undefined" && window.process && window.process.type === "renderer";
    }
    function isAlpine(platform4) {
      return platform4 === "linux" && fs.existsSync("/etc/alpine-release");
    }
    load.parseTags = parseTags;
    load.matchTags = matchTags;
    load.compareTags = compareTags;
    load.parseTuple = parseTuple;
    load.matchTuple = matchTuple;
    load.compareTuples = compareTuples;
  }
});

// ../../node_modules/node-gyp-build/index.js
var require_node_gyp_build2 = __commonJS({
  "../../node_modules/node-gyp-build/index.js"(exports, module) {
    var runtimeRequire = typeof __webpack_require__ === "function" ? __non_webpack_require__ : __require;
    if (typeof runtimeRequire.addon === "function") {
      module.exports = runtimeRequire.addon.bind(runtimeRequire);
    } else {
      module.exports = require_node_gyp_build();
    }
  }
});

// ../../node_modules/bufferutil/fallback.js
var require_fallback = __commonJS({
  "../../node_modules/bufferutil/fallback.js"(exports, module) {
    "use strict";
    var mask = (source, mask2, output, offset, length) => {
      for (var i = 0; i < length; i++) {
        output[offset + i] = source[i] ^ mask2[i & 3];
      }
    };
    var unmask = (buffer, mask2) => {
      const length = buffer.length;
      for (var i = 0; i < length; i++) {
        buffer[i] ^= mask2[i & 3];
      }
    };
    module.exports = { mask, unmask };
  }
});

// ../../node_modules/bufferutil/index.js
var require_bufferutil = __commonJS({
  "../../node_modules/bufferutil/index.js"(exports, module) {
    "use strict";
    try {
      module.exports = require_node_gyp_build2()(__dirname);
    } catch (e) {
      module.exports = require_fallback();
    }
  }
});

// ../../node_modules/ws/lib/buffer-util.js
var require_buffer_util = __commonJS({
  "../../node_modules/ws/lib/buffer-util.js"(exports, module) {
    "use strict";
    var { websocketMask, websocketUnmask } = __require("http");
    var { EMPTY_BUFFER } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    function concat(list, totalLength) {
      if (list.length === 0) return EMPTY_BUFFER;
      if (list.length === 1) return list[0];
      const target = Buffer.allocUnsafe(totalLength);
      let offset = 0;
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        target.set(buf, offset);
        offset += buf.length;
      }
      if (offset < totalLength) {
        return new FastBuffer(target.buffer, target.byteOffset, offset);
      }
      return target;
    }
    function _mask(source, mask, output, offset, length) {
      for (let i = 0; i < length; i++) {
        output[offset + i] = source[i] ^ mask[i & 3];
      }
    }
    function _unmask(buffer, mask) {
      for (let i = 0; i < buffer.length; i++) {
        buffer[i] ^= mask[i & 3];
      }
    }
    function toArrayBuffer(buf) {
      if (buf.length === buf.buffer.byteLength) {
        return buf.buffer;
      }
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    }
    function toBuffer(data) {
      toBuffer.readOnly = true;
      if (Buffer.isBuffer(data)) return data;
      let buf;
      if (data instanceof ArrayBuffer) {
        buf = new FastBuffer(data);
      } else if (ArrayBuffer.isView(data)) {
        buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
      } else {
        buf = Buffer.from(data);
        toBuffer.readOnly = false;
      }
      return buf;
    }
    module.exports = {
      concat,
      mask: _mask,
      toArrayBuffer,
      toBuffer,
      unmask: _unmask
    };
    if (websocketMask) {
      module.exports.mask = function(source, mask, output, offset, length) {
        if (length < 24) _mask(source, mask, output, offset, length);
        else websocketMask(source, mask, output, offset, length);
      };
      module.exports.unmask = function(buffer, mask) {
        if (buffer.length < 24) _unmask(buffer, mask);
        else websocketUnmask(buffer, mask);
      };
    } else if (!process.env.WS_NO_BUFFER_UTIL) {
      try {
        const bufferUtil = require_bufferutil();
        module.exports.mask = function(source, mask, output, offset, length) {
          if (length < 48) _mask(source, mask, output, offset, length);
          else bufferUtil.mask(source, mask, output, offset, length);
        };
        module.exports.unmask = function(buffer, mask) {
          if (buffer.length < 32) _unmask(buffer, mask);
          else bufferUtil.unmask(buffer, mask);
        };
      } catch (e) {
      }
    }
  }
});

// ../../node_modules/ws/lib/limiter.js
var require_limiter = __commonJS({
  "../../node_modules/ws/lib/limiter.js"(exports, module) {
    "use strict";
    var kDone = /* @__PURE__ */ Symbol("kDone");
    var kRun = /* @__PURE__ */ Symbol("kRun");
    var Limiter = class {
      /**
       * Creates a new `Limiter`.
       *
       * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
       *     to run concurrently
       */
      constructor(concurrency) {
        this[kDone] = () => {
          this.pending--;
          this[kRun]();
        };
        this.concurrency = concurrency || Infinity;
        this.jobs = [];
        this.pending = 0;
      }
      /**
       * Adds a job to the queue.
       *
       * @param {Function} job The job to run
       * @public
       */
      add(job) {
        this.jobs.push(job);
        this[kRun]();
      }
      /**
       * Removes a job from the queue and runs it if possible.
       *
       * @private
       */
      [kRun]() {
        if (this.pending === this.concurrency) return;
        if (this.jobs.length) {
          const job = this.jobs.shift();
          this.pending++;
          job(this[kDone]);
        }
      }
    };
    module.exports = Limiter;
  }
});

// ../../node_modules/ws/lib/permessage-deflate.js
var require_permessage_deflate = __commonJS({
  "../../node_modules/ws/lib/permessage-deflate.js"(exports, module) {
    "use strict";
    var zlib = __require("zlib");
    var bufferUtil = require_buffer_util();
    var Limiter = require_limiter();
    var { kStatusCode } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    var TRAILER = Buffer.from([0, 0, 255, 255]);
    var kPerMessageDeflate = /* @__PURE__ */ Symbol("permessage-deflate");
    var kTotalLength = /* @__PURE__ */ Symbol("total-length");
    var kCallback = /* @__PURE__ */ Symbol("callback");
    var kBuffers = /* @__PURE__ */ Symbol("buffers");
    var kError = /* @__PURE__ */ Symbol("error");
    var zlibLimiter;
    var PerMessageDeflate2 = class {
      /**
       * Creates a PerMessageDeflate instance.
       *
       * @param {Object} [options] Configuration options
       * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
       *     for, or request, a custom client window size
       * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
       *     acknowledge disabling of client context takeover
       * @param {Number} [options.concurrencyLimit=10] The number of concurrent
       *     calls to zlib
       * @param {Boolean} [options.isServer=false] Create the instance in either
       *     server or client mode
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
       *     use of a custom server window size
       * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
       *     disabling of server context takeover
       * @param {Number} [options.threshold=1024] Size (in bytes) below which
       *     messages should not be compressed if context takeover is disabled
       * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
       *     deflate
       * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
       *     inflate
       */
      constructor(options) {
        this._options = options || {};
        this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024;
        this._maxPayload = this._options.maxPayload | 0;
        this._isServer = !!this._options.isServer;
        this._deflate = null;
        this._inflate = null;
        this.params = null;
        if (!zlibLimiter) {
          const concurrency = this._options.concurrencyLimit !== void 0 ? this._options.concurrencyLimit : 10;
          zlibLimiter = new Limiter(concurrency);
        }
      }
      /**
       * @type {String}
       */
      static get extensionName() {
        return "permessage-deflate";
      }
      /**
       * Create an extension negotiation offer.
       *
       * @return {Object} Extension parameters
       * @public
       */
      offer() {
        const params = {};
        if (this._options.serverNoContextTakeover) {
          params.server_no_context_takeover = true;
        }
        if (this._options.clientNoContextTakeover) {
          params.client_no_context_takeover = true;
        }
        if (this._options.serverMaxWindowBits) {
          params.server_max_window_bits = this._options.serverMaxWindowBits;
        }
        if (this._options.clientMaxWindowBits) {
          params.client_max_window_bits = this._options.clientMaxWindowBits;
        } else if (this._options.clientMaxWindowBits == null) {
          params.client_max_window_bits = true;
        }
        return params;
      }
      /**
       * Accept an extension negotiation offer/response.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Object} Accepted configuration
       * @public
       */
      accept(configurations) {
        configurations = this.normalizeParams(configurations);
        this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations);
        return this.params;
      }
      /**
       * Releases all resources used by the extension.
       *
       * @public
       */
      cleanup() {
        if (this._inflate) {
          this._inflate.close();
          this._inflate = null;
        }
        if (this._deflate) {
          const callback = this._deflate[kCallback];
          this._deflate.close();
          this._deflate = null;
          if (callback) {
            callback(
              new Error(
                "The deflate stream was closed while data was being processed"
              )
            );
          }
        }
      }
      /**
       *  Accept an extension negotiation offer.
       *
       * @param {Array} offers The extension negotiation offers
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsServer(offers) {
        const opts = this._options;
        const accepted = offers.find((params) => {
          if (opts.serverNoContextTakeover === false && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === false || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && (typeof params.client_max_window_bits === "number" ? opts.clientMaxWindowBits > params.client_max_window_bits : !params.client_max_window_bits)) {
            return false;
          }
          return true;
        });
        if (!accepted) {
          throw new Error("None of the extension offers can be accepted");
        }
        if (opts.serverNoContextTakeover) {
          accepted.server_no_context_takeover = true;
        }
        if (opts.clientNoContextTakeover) {
          accepted.client_no_context_takeover = true;
        }
        if (typeof opts.serverMaxWindowBits === "number") {
          accepted.server_max_window_bits = opts.serverMaxWindowBits;
        }
        if (typeof opts.clientMaxWindowBits === "number") {
          accepted.client_max_window_bits = opts.clientMaxWindowBits;
        } else if (accepted.client_max_window_bits === true || opts.clientMaxWindowBits === false) {
          delete accepted.client_max_window_bits;
        }
        return accepted;
      }
      /**
       * Accept the extension negotiation response.
       *
       * @param {Array} response The extension negotiation response
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsClient(response) {
        const params = response[0];
        if (this._options.clientNoContextTakeover === false && params.client_no_context_takeover) {
          throw new Error('Unexpected parameter "client_no_context_takeover"');
        }
        if (!params.client_max_window_bits) {
          if (typeof this._options.clientMaxWindowBits === "number") {
            params.client_max_window_bits = this._options.clientMaxWindowBits;
          }
        } else if (this._options.clientMaxWindowBits === false || typeof this._options.clientMaxWindowBits === "number" && params.client_max_window_bits > this._options.clientMaxWindowBits) {
          throw new Error(
            'Unexpected or invalid parameter "client_max_window_bits"'
          );
        }
        return params;
      }
      /**
       * Normalize parameters.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Array} The offers/response with normalized parameters
       * @private
       */
      normalizeParams(configurations) {
        configurations.forEach((params) => {
          Object.keys(params).forEach((key) => {
            let value = params[key];
            if (value.length > 1) {
              throw new Error(`Parameter "${key}" must have only a single value`);
            }
            value = value[0];
            if (key === "client_max_window_bits") {
              if (value !== true) {
                const num = +value;
                if (!Number.isInteger(num) || num < 8 || num > 15) {
                  throw new TypeError(
                    `Invalid value for parameter "${key}": ${value}`
                  );
                }
                value = num;
              } else if (!this._isServer) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else if (key === "server_max_window_bits") {
              const num = +value;
              if (!Number.isInteger(num) || num < 8 || num > 15) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
              value = num;
            } else if (key === "client_no_context_takeover" || key === "server_no_context_takeover") {
              if (value !== true) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else {
              throw new Error(`Unknown parameter "${key}"`);
            }
            params[key] = value;
          });
        });
        return configurations;
      }
      /**
       * Decompress data. Concurrency limited.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      decompress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._decompress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Compress data. Concurrency limited.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      compress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._compress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Decompress data.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _decompress(data, fin, callback) {
        const endpoint = this._isServer ? "client" : "server";
        if (!this._inflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._inflate = zlib.createInflateRaw({
            ...this._options.zlibInflateOptions,
            windowBits
          });
          this._inflate[kPerMessageDeflate] = this;
          this._inflate[kTotalLength] = 0;
          this._inflate[kBuffers] = [];
          this._inflate.on("error", inflateOnError);
          this._inflate.on("data", inflateOnData);
        }
        this._inflate[kCallback] = callback;
        this._inflate.write(data);
        if (fin) this._inflate.write(TRAILER);
        this._inflate.flush(() => {
          const err = this._inflate[kError];
          if (err) {
            this._inflate.close();
            this._inflate = null;
            callback(err);
            return;
          }
          const data2 = bufferUtil.concat(
            this._inflate[kBuffers],
            this._inflate[kTotalLength]
          );
          if (this._inflate._readableState.endEmitted) {
            this._inflate.close();
            this._inflate = null;
          } else {
            this._inflate[kTotalLength] = 0;
            this._inflate[kBuffers] = [];
            if (fin && this.params[`${endpoint}_no_context_takeover`]) {
              this._inflate.reset();
            }
          }
          callback(null, data2);
        });
      }
      /**
       * Compress data.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _compress(data, fin, callback) {
        const endpoint = this._isServer ? "server" : "client";
        if (!this._deflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._deflate = zlib.createDeflateRaw({
            ...this._options.zlibDeflateOptions,
            windowBits
          });
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          this._deflate.on("data", deflateOnData);
        }
        this._deflate[kCallback] = callback;
        this._deflate.write(data);
        this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
          if (!this._deflate) {
            return;
          }
          let data2 = bufferUtil.concat(
            this._deflate[kBuffers],
            this._deflate[kTotalLength]
          );
          if (fin) {
            data2 = new FastBuffer(data2.buffer, data2.byteOffset, data2.length - 4);
          }
          this._deflate[kCallback] = null;
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          if (fin && this.params[`${endpoint}_no_context_takeover`]) {
            this._deflate.reset();
          }
          callback(null, data2);
        });
      }
    };
    module.exports = PerMessageDeflate2;
    function deflateOnData(chunk) {
      this[kBuffers].push(chunk);
      this[kTotalLength] += chunk.length;
    }
    function inflateOnData(chunk) {
      this[kTotalLength] += chunk.length;
      if (this[kPerMessageDeflate]._maxPayload < 1 || this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload) {
        this[kBuffers].push(chunk);
        return;
      }
      this[kError] = new RangeError("Max payload size exceeded");
      this[kError].code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
      this[kError][kStatusCode] = 1009;
      this.removeListener("data", inflateOnData);
      this.reset();
    }
    function inflateOnError(err) {
      this[kPerMessageDeflate]._inflate = null;
      if (this[kError]) {
        this[kCallback](this[kError]);
        return;
      }
      err[kStatusCode] = 1007;
      this[kCallback](err);
    }
  }
});

// ../../node_modules/utf-8-validate/fallback.js
var require_fallback2 = __commonJS({
  "../../node_modules/utf-8-validate/fallback.js"(exports, module) {
    "use strict";
    function isValidUTF8(buf) {
      const len = buf.length;
      let i = 0;
      while (i < len) {
        if ((buf[i] & 128) === 0) {
          i++;
        } else if ((buf[i] & 224) === 192) {
          if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
            return false;
          }
          i += 2;
        } else if ((buf[i] & 240) === 224) {
          if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // overlong
          buf[i] === 237 && (buf[i + 1] & 224) === 160) {
            return false;
          }
          i += 3;
        } else if ((buf[i] & 248) === 240) {
          if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // overlong
          buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
            return false;
          }
          i += 4;
        } else {
          return false;
        }
      }
      return true;
    }
    module.exports = isValidUTF8;
  }
});

// ../../node_modules/utf-8-validate/index.js
var require_utf_8_validate = __commonJS({
  "../../node_modules/utf-8-validate/index.js"(exports, module) {
    "use strict";
    try {
      module.exports = require_node_gyp_build2()(__dirname);
    } catch (e) {
      module.exports = require_fallback2();
    }
  }
});

// ../../node_modules/ws/lib/validation.js
var require_validation = __commonJS({
  "../../node_modules/ws/lib/validation.js"(exports, module) {
    "use strict";
    var { isUtf8 } = __require("buffer");
    var { hasBlob } = require_constants();
    var tokenChars = [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 0 - 15
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 16 - 31
      0,
      1,
      0,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      1,
      1,
      0,
      1,
      1,
      0,
      // 32 - 47
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      // 48 - 63
      0,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 64 - 79
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      1,
      1,
      // 80 - 95
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 96 - 111
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      1,
      0,
      1,
      0
      // 112 - 127
    ];
    function isValidStatusCode(code) {
      return code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
    }
    function _isValidUTF8(buf) {
      const len = buf.length;
      let i = 0;
      while (i < len) {
        if ((buf[i] & 128) === 0) {
          i++;
        } else if ((buf[i] & 224) === 192) {
          if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
            return false;
          }
          i += 2;
        } else if ((buf[i] & 240) === 224) {
          if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // Overlong
          buf[i] === 237 && (buf[i + 1] & 224) === 160) {
            return false;
          }
          i += 3;
        } else if ((buf[i] & 248) === 240) {
          if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // Overlong
          buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
            return false;
          }
          i += 4;
        } else {
          return false;
        }
      }
      return true;
    }
    function isBlob(value) {
      return hasBlob && typeof value === "object" && typeof value.arrayBuffer === "function" && typeof value.type === "string" && typeof value.stream === "function" && (value[Symbol.toStringTag] === "Blob" || value[Symbol.toStringTag] === "File");
    }
    module.exports = {
      isBlob,
      isValidStatusCode,
      isValidUTF8: _isValidUTF8,
      tokenChars
    };
    if (isUtf8) {
      module.exports.isValidUTF8 = function(buf) {
        return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
      };
    } else if (!process.env.WS_NO_UTF_8_VALIDATE) {
      try {
        const isValidUTF8 = require_utf_8_validate();
        module.exports.isValidUTF8 = function(buf) {
          return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
        };
      } catch (e) {
      }
    }
  }
});

// ../../node_modules/ws/lib/receiver.js
var require_receiver = __commonJS({
  "../../node_modules/ws/lib/receiver.js"(exports, module) {
    "use strict";
    var { Writable } = __require("stream");
    var PerMessageDeflate2 = require_permessage_deflate();
    var {
      BINARY_TYPES,
      EMPTY_BUFFER,
      kStatusCode,
      kWebSocket
    } = require_constants();
    var { concat, toArrayBuffer, unmask } = require_buffer_util();
    var { isValidStatusCode, isValidUTF8 } = require_validation();
    var FastBuffer = Buffer[Symbol.species];
    var GET_INFO = 0;
    var GET_PAYLOAD_LENGTH_16 = 1;
    var GET_PAYLOAD_LENGTH_64 = 2;
    var GET_MASK = 3;
    var GET_DATA = 4;
    var INFLATING = 5;
    var DEFER_EVENT = 6;
    var Receiver2 = class extends Writable {
      /**
       * Creates a Receiver instance.
       *
       * @param {Object} [options] Options object
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {String} [options.binaryType=nodebuffer] The type for binary data
       * @param {Object} [options.extensions] An object containing the negotiated
       *     extensions
       * @param {Boolean} [options.isServer=false] Specifies whether to operate in
       *     client or server mode
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       */
      constructor(options = {}) {
        super();
        this._allowSynchronousEvents = options.allowSynchronousEvents !== void 0 ? options.allowSynchronousEvents : true;
        this._binaryType = options.binaryType || BINARY_TYPES[0];
        this._extensions = options.extensions || {};
        this._isServer = !!options.isServer;
        this._maxBufferedChunks = options.maxBufferedChunks | 0;
        this._maxFragments = options.maxFragments | 0;
        this._maxPayload = options.maxPayload | 0;
        this._skipUTF8Validation = !!options.skipUTF8Validation;
        this[kWebSocket] = void 0;
        this._bufferedBytes = 0;
        this._buffers = [];
        this._compressed = false;
        this._payloadLength = 0;
        this._mask = void 0;
        this._fragmented = 0;
        this._masked = false;
        this._fin = false;
        this._opcode = 0;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._numFragments = 0;
        this._fragments = [];
        this._errored = false;
        this._loop = false;
        this._state = GET_INFO;
      }
      /**
       * Implements `Writable.prototype._write()`.
       *
       * @param {Buffer} chunk The chunk of data to write
       * @param {String} encoding The character encoding of `chunk`
       * @param {Function} cb Callback
       * @private
       */
      _write(chunk, encoding, cb) {
        if (this._opcode === 8 && this._state == GET_INFO) return cb();
        if (this._maxBufferedChunks > 0 && this._buffers.length >= this._maxBufferedChunks) {
          cb(
            this.createError(
              RangeError,
              "Too many buffered chunks",
              false,
              1008,
              "WS_ERR_TOO_MANY_BUFFERED_PARTS"
            )
          );
          return;
        }
        this._bufferedBytes += chunk.length;
        this._buffers.push(chunk);
        this.startLoop(cb);
      }
      /**
       * Consumes `n` bytes from the buffered data.
       *
       * @param {Number} n The number of bytes to consume
       * @return {Buffer} The consumed bytes
       * @private
       */
      consume(n) {
        this._bufferedBytes -= n;
        if (n === this._buffers[0].length) return this._buffers.shift();
        if (n < this._buffers[0].length) {
          const buf = this._buffers[0];
          this._buffers[0] = new FastBuffer(
            buf.buffer,
            buf.byteOffset + n,
            buf.length - n
          );
          return new FastBuffer(buf.buffer, buf.byteOffset, n);
        }
        const dst = Buffer.allocUnsafe(n);
        do {
          const buf = this._buffers[0];
          const offset = dst.length - n;
          if (n >= buf.length) {
            dst.set(this._buffers.shift(), offset);
          } else {
            dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n), offset);
            this._buffers[0] = new FastBuffer(
              buf.buffer,
              buf.byteOffset + n,
              buf.length - n
            );
          }
          n -= buf.length;
        } while (n > 0);
        return dst;
      }
      /**
       * Starts the parsing loop.
       *
       * @param {Function} cb Callback
       * @private
       */
      startLoop(cb) {
        this._loop = true;
        do {
          switch (this._state) {
            case GET_INFO:
              this.getInfo(cb);
              break;
            case GET_PAYLOAD_LENGTH_16:
              this.getPayloadLength16(cb);
              break;
            case GET_PAYLOAD_LENGTH_64:
              this.getPayloadLength64(cb);
              break;
            case GET_MASK:
              this.getMask();
              break;
            case GET_DATA:
              this.getData(cb);
              break;
            case INFLATING:
            case DEFER_EVENT:
              this._loop = false;
              return;
          }
        } while (this._loop);
        if (!this._errored) cb();
      }
      /**
       * Reads the first two bytes of a frame.
       *
       * @param {Function} cb Callback
       * @private
       */
      getInfo(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        const buf = this.consume(2);
        if ((buf[0] & 48) !== 0) {
          const error = this.createError(
            RangeError,
            "RSV2 and RSV3 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_2_3"
          );
          cb(error);
          return;
        }
        const compressed = (buf[0] & 64) === 64;
        if (compressed && !this._extensions[PerMessageDeflate2.extensionName]) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        this._fin = (buf[0] & 128) === 128;
        this._opcode = buf[0] & 15;
        this._payloadLength = buf[1] & 127;
        if (this._opcode === 0) {
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (!this._fragmented) {
            const error = this.createError(
              RangeError,
              "invalid opcode 0",
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._opcode = this._fragmented;
        } else if (this._opcode === 1 || this._opcode === 2) {
          if (this._fragmented) {
            const error = this.createError(
              RangeError,
              `invalid opcode ${this._opcode}`,
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._compressed = compressed;
        } else if (this._opcode > 7 && this._opcode < 11) {
          if (!this._fin) {
            const error = this.createError(
              RangeError,
              "FIN must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_FIN"
            );
            cb(error);
            return;
          }
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (this._payloadLength > 125 || this._opcode === 8 && this._payloadLength === 1) {
            const error = this.createError(
              RangeError,
              `invalid payload length ${this._payloadLength}`,
              true,
              1002,
              "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"
            );
            cb(error);
            return;
          }
        } else {
          const error = this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
        this._masked = (buf[1] & 128) === 128;
        if (this._isServer) {
          if (!this._masked) {
            const error = this.createError(
              RangeError,
              "MASK must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_MASK"
            );
            cb(error);
            return;
          }
        } else if (this._masked) {
          const error = this.createError(
            RangeError,
            "MASK must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_MASK"
          );
          cb(error);
          return;
        }
        if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
        else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
        else this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+16).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength16(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        this._payloadLength = this.consume(2).readUInt16BE(0);
        this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+64).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength64(cb) {
        if (this._bufferedBytes < 8) {
          this._loop = false;
          return;
        }
        const buf = this.consume(8);
        const num = buf.readUInt32BE(0);
        if (num > Math.pow(2, 53 - 32) - 1) {
          const error = this.createError(
            RangeError,
            "Unsupported WebSocket frame: payload length > 2^53 - 1",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"
          );
          cb(error);
          return;
        }
        this._payloadLength = num * Math.pow(2, 32) + buf.readUInt32BE(4);
        this.haveLength(cb);
      }
      /**
       * Payload length has been read.
       *
       * @param {Function} cb Callback
       * @private
       */
      haveLength(cb) {
        if (this._payloadLength && this._opcode < 8) {
          this._totalPayloadLength += this._payloadLength;
          if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
            const error = this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
            );
            cb(error);
            return;
          }
        }
        if (this._masked) this._state = GET_MASK;
        else this._state = GET_DATA;
      }
      /**
       * Reads mask bytes.
       *
       * @private
       */
      getMask() {
        if (this._bufferedBytes < 4) {
          this._loop = false;
          return;
        }
        this._mask = this.consume(4);
        this._state = GET_DATA;
      }
      /**
       * Reads data bytes.
       *
       * @param {Function} cb Callback
       * @private
       */
      getData(cb) {
        let data = EMPTY_BUFFER;
        if (this._payloadLength) {
          if (this._bufferedBytes < this._payloadLength) {
            this._loop = false;
            return;
          }
          data = this.consume(this._payloadLength);
          if (this._masked && (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0) {
            unmask(data, this._mask);
          }
        }
        this._mask = void 0;
        if (this._opcode > 7) {
          this.controlMessage(data, cb);
          return;
        }
        if (this._maxFragments > 0 && ++this._numFragments > this._maxFragments) {
          const error = this.createError(
            RangeError,
            "Too many message fragments",
            false,
            1008,
            "WS_ERR_TOO_MANY_BUFFERED_PARTS"
          );
          cb(error);
          return;
        }
        if (this._compressed) {
          this._state = INFLATING;
          this.decompress(data, cb);
          return;
        }
        if (data.length) {
          this._messageLength = this._totalPayloadLength;
          this._fragments.push(data);
        }
        this.dataMessage(cb);
      }
      /**
       * Decompresses data.
       *
       * @param {Buffer} data Compressed data
       * @param {Function} cb Callback
       * @private
       */
      decompress(data, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate2.extensionName];
        perMessageDeflate.decompress(data, this._fin, (err, buf) => {
          if (err) return cb(err);
          if (buf.length) {
            this._messageLength += buf.length;
            if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
              const error = this.createError(
                RangeError,
                "Max payload size exceeded",
                false,
                1009,
                "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
              );
              cb(error);
              return;
            }
            this._fragments.push(buf);
          }
          this.dataMessage(cb);
          if (this._state === GET_INFO) this.startLoop(cb);
        });
      }
      /**
       * Handles a data message.
       *
       * @param {Function} cb Callback
       * @private
       */
      dataMessage(cb) {
        if (!this._fin) {
          this._state = GET_INFO;
          return;
        }
        const messageLength = this._messageLength;
        const fragments = this._fragments;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._fragmented = 0;
        this._numFragments = 0;
        this._fragments = [];
        if (this._opcode === 2) {
          let data;
          if (this._binaryType === "nodebuffer") {
            data = concat(fragments, messageLength);
          } else if (this._binaryType === "arraybuffer") {
            data = toArrayBuffer(concat(fragments, messageLength));
          } else if (this._binaryType === "blob") {
            data = new Blob(fragments);
          } else {
            data = fragments;
          }
          if (this._allowSynchronousEvents) {
            this.emit("message", data, true);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", data, true);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        } else {
          const buf = concat(fragments, messageLength);
          if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
            const error = this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8"
            );
            cb(error);
            return;
          }
          if (this._state === INFLATING || this._allowSynchronousEvents) {
            this.emit("message", buf, false);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", buf, false);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        }
      }
      /**
       * Handles a control message.
       *
       * @param {Buffer} data Data to handle
       * @return {(Error|RangeError|undefined)} A possible error
       * @private
       */
      controlMessage(data, cb) {
        if (this._opcode === 8) {
          if (data.length === 0) {
            this._loop = false;
            this.emit("conclude", 1005, EMPTY_BUFFER);
            this.end();
          } else {
            const code = data.readUInt16BE(0);
            if (!isValidStatusCode(code)) {
              const error = this.createError(
                RangeError,
                `invalid status code ${code}`,
                true,
                1002,
                "WS_ERR_INVALID_CLOSE_CODE"
              );
              cb(error);
              return;
            }
            const buf = new FastBuffer(
              data.buffer,
              data.byteOffset + 2,
              data.length - 2
            );
            if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
              const error = this.createError(
                Error,
                "invalid UTF-8 sequence",
                true,
                1007,
                "WS_ERR_INVALID_UTF8"
              );
              cb(error);
              return;
            }
            this._loop = false;
            this.emit("conclude", code, buf);
            this.end();
          }
          this._state = GET_INFO;
          return;
        }
        if (this._allowSynchronousEvents) {
          this.emit(this._opcode === 9 ? "ping" : "pong", data);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit(this._opcode === 9 ? "ping" : "pong", data);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      }
      /**
       * Builds an error object.
       *
       * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
       * @param {String} message The error message
       * @param {Boolean} prefix Specifies whether or not to add a default prefix to
       *     `message`
       * @param {Number} statusCode The status code
       * @param {String} errorCode The exposed error code
       * @return {(Error|RangeError)} The error
       * @private
       */
      createError(ErrorCtor, message, prefix, statusCode, errorCode) {
        this._loop = false;
        this._errored = true;
        const err = new ErrorCtor(
          prefix ? `Invalid WebSocket frame: ${message}` : message
        );
        Error.captureStackTrace(err, this.createError);
        err.code = errorCode;
        err[kStatusCode] = statusCode;
        return err;
      }
    };
    module.exports = Receiver2;
  }
});

// ../../node_modules/ws/lib/sender.js
var require_sender = __commonJS({
  "../../node_modules/ws/lib/sender.js"(exports, module) {
    "use strict";
    var { Duplex } = __require("stream");
    var { randomFillSync } = __require("crypto");
    var {
      types: { isUint8Array }
    } = __require("util");
    var PerMessageDeflate2 = require_permessage_deflate();
    var { EMPTY_BUFFER, kWebSocket, NOOP } = require_constants();
    var { isBlob, isValidStatusCode } = require_validation();
    var { mask: applyMask, toBuffer } = require_buffer_util();
    var kByteLength = /* @__PURE__ */ Symbol("kByteLength");
    var maskBuffer = Buffer.alloc(4);
    var RANDOM_POOL_SIZE = 8 * 1024;
    var randomPool;
    var randomPoolPointer = RANDOM_POOL_SIZE;
    var DEFAULT2 = 0;
    var DEFLATING = 1;
    var GET_BLOB_DATA = 2;
    var Sender2 = class _Sender {
      /**
       * Creates a Sender instance.
       *
       * @param {Duplex} socket The connection socket
       * @param {Object} [extensions] An object containing the negotiated extensions
       * @param {Function} [generateMask] The function used to generate the masking
       *     key
       */
      constructor(socket, extensions, generateMask) {
        this._extensions = extensions || {};
        if (generateMask) {
          this._generateMask = generateMask;
          this._maskBuffer = Buffer.alloc(4);
        }
        this._socket = socket;
        this._firstFragment = true;
        this._compress = false;
        this._bufferedBytes = 0;
        this._queue = [];
        this._state = DEFAULT2;
        this.onerror = NOOP;
        this[kWebSocket] = void 0;
      }
      /**
       * Frames a piece of data according to the HyBi WebSocket protocol.
       *
       * @param {(Buffer|String)} data The data to frame
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @return {(Buffer|String)[]} The framed data
       * @public
       */
      static frame(data, options) {
        let mask;
        let merge = false;
        let offset = 2;
        let skipMasking = false;
        if (options.mask) {
          mask = options.maskBuffer || maskBuffer;
          if (options.generateMask) {
            options.generateMask(mask);
          } else {
            if (randomPoolPointer === RANDOM_POOL_SIZE) {
              if (randomPool === void 0) {
                randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
              }
              randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
              randomPoolPointer = 0;
            }
            mask[0] = randomPool[randomPoolPointer++];
            mask[1] = randomPool[randomPoolPointer++];
            mask[2] = randomPool[randomPoolPointer++];
            mask[3] = randomPool[randomPoolPointer++];
          }
          skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
          offset = 6;
        }
        let dataLength;
        if (typeof data === "string") {
          if ((!options.mask || skipMasking) && options[kByteLength] !== void 0) {
            dataLength = options[kByteLength];
          } else {
            data = Buffer.from(data);
            dataLength = data.length;
          }
        } else {
          dataLength = data.length;
          merge = options.mask && options.readOnly && !skipMasking;
        }
        let payloadLength = dataLength;
        if (dataLength >= 65536) {
          offset += 8;
          payloadLength = 127;
        } else if (dataLength > 125) {
          offset += 2;
          payloadLength = 126;
        }
        const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
        target[0] = options.fin ? options.opcode | 128 : options.opcode;
        if (options.rsv1) target[0] |= 64;
        target[1] = payloadLength;
        if (payloadLength === 126) {
          target.writeUInt16BE(dataLength, 2);
        } else if (payloadLength === 127) {
          target[2] = target[3] = 0;
          target.writeUIntBE(dataLength, 4, 6);
        }
        if (!options.mask) {
          return dataLength ? [target, data] : [target];
        }
        target[1] |= 128;
        target[offset - 4] = mask[0];
        target[offset - 3] = mask[1];
        target[offset - 2] = mask[2];
        target[offset - 1] = mask[3];
        if (!dataLength) return [target];
        if (skipMasking) return [target, data];
        if (merge) {
          applyMask(data, mask, target, offset, dataLength);
          return [target];
        }
        applyMask(data, mask, data, 0, dataLength);
        return [target, data];
      }
      /**
       * Sends a close message to the other peer.
       *
       * @param {Number} [code] The status code component of the body
       * @param {(String|Buffer)} [data] The message component of the body
       * @param {Boolean} [mask=false] Specifies whether or not to mask the message
       * @param {Function} [cb] Callback
       * @public
       */
      close(code, data, mask, cb) {
        let buf;
        if (code === void 0) {
          buf = EMPTY_BUFFER;
        } else if (typeof code !== "number" || !isValidStatusCode(code)) {
          throw new TypeError("First argument must be a valid error code number");
        } else if (data === void 0 || !data.length) {
          buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
        } else {
          const length = Buffer.byteLength(data);
          if (length > 123) {
            throw new RangeError("The message must not be greater than 123 bytes");
          }
          buf = Buffer.allocUnsafe(2 + length);
          buf.writeUInt16BE(code, 0);
          if (typeof data === "string") {
            buf.write(data, 2);
          } else if (isUint8Array(data)) {
            buf.set(data, 2);
          } else {
            throw new TypeError("Second argument must be a string or a Uint8Array");
          }
        }
        const options = {
          [kByteLength]: buf.length,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 8,
          readOnly: false,
          rsv1: false
        };
        if (this._state !== DEFAULT2) {
          this.enqueue([this.dispatch, buf, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(buf, options), cb);
        }
      }
      /**
       * Sends a ping message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      ping(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 9,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT2) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT2) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a pong message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      pong(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 10,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT2) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT2) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a data message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Object} options Options object
       * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
       *     or text
       * @param {Boolean} [options.compress=false] Specifies whether or not to
       *     compress `data`
       * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Function} [cb] Callback
       * @public
       */
      send(data, options, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate2.extensionName];
        let opcode = options.binary ? 2 : 1;
        let rsv1 = options.compress;
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (this._firstFragment) {
          this._firstFragment = false;
          if (rsv1 && perMessageDeflate && perMessageDeflate.params[perMessageDeflate._isServer ? "server_no_context_takeover" : "client_no_context_takeover"]) {
            rsv1 = byteLength >= perMessageDeflate._threshold;
          }
          this._compress = rsv1;
        } else {
          rsv1 = false;
          opcode = 0;
        }
        if (options.fin) this._firstFragment = true;
        const opts = {
          [kByteLength]: byteLength,
          fin: options.fin,
          generateMask: this._generateMask,
          mask: options.mask,
          maskBuffer: this._maskBuffer,
          opcode,
          readOnly,
          rsv1
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT2) {
            this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
          } else {
            this.getBlobData(data, this._compress, opts, cb);
          }
        } else if (this._state !== DEFAULT2) {
          this.enqueue([this.dispatch, data, this._compress, opts, cb]);
        } else {
          this.dispatch(data, this._compress, opts, cb);
        }
      }
      /**
       * Gets the contents of a blob as binary data.
       *
       * @param {Blob} blob The blob
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     the data
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      getBlobData(blob, compress, options, cb) {
        this._bufferedBytes += options[kByteLength];
        this._state = GET_BLOB_DATA;
        blob.arrayBuffer().then((arrayBuffer) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while the blob was being read"
            );
            process.nextTick(callCallbacks, this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          const data = toBuffer(arrayBuffer);
          if (!compress) {
            this._state = DEFAULT2;
            this.sendFrame(_Sender.frame(data, options), cb);
            this.dequeue();
          } else {
            this.dispatch(data, compress, options, cb);
          }
        }).catch((err) => {
          process.nextTick(onError, this, err, cb);
        });
      }
      /**
       * Dispatches a message.
       *
       * @param {(Buffer|String)} data The message to send
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     `data`
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      dispatch(data, compress, options, cb) {
        if (!compress) {
          this.sendFrame(_Sender.frame(data, options), cb);
          return;
        }
        const perMessageDeflate = this._extensions[PerMessageDeflate2.extensionName];
        this._bufferedBytes += options[kByteLength];
        this._state = DEFLATING;
        perMessageDeflate.compress(data, options.fin, (_, buf) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while data was being compressed"
            );
            callCallbacks(this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          this._state = DEFAULT2;
          options.readOnly = false;
          this.sendFrame(_Sender.frame(buf, options), cb);
          this.dequeue();
        });
      }
      /**
       * Executes queued send operations.
       *
       * @private
       */
      dequeue() {
        while (this._state === DEFAULT2 && this._queue.length) {
          const params = this._queue.shift();
          this._bufferedBytes -= params[3][kByteLength];
          Reflect.apply(params[0], this, params.slice(1));
        }
      }
      /**
       * Enqueues a send operation.
       *
       * @param {Array} params Send operation parameters.
       * @private
       */
      enqueue(params) {
        this._bufferedBytes += params[3][kByteLength];
        this._queue.push(params);
      }
      /**
       * Sends a frame.
       *
       * @param {(Buffer | String)[]} list The frame to send
       * @param {Function} [cb] Callback
       * @private
       */
      sendFrame(list, cb) {
        if (list.length === 2) {
          this._socket.cork();
          this._socket.write(list[0]);
          this._socket.write(list[1], cb);
          this._socket.uncork();
        } else {
          this._socket.write(list[0], cb);
        }
      }
    };
    module.exports = Sender2;
    function callCallbacks(sender, err, cb) {
      if (typeof cb === "function") cb(err);
      for (let i = 0; i < sender._queue.length; i++) {
        const params = sender._queue[i];
        const callback = params[params.length - 1];
        if (typeof callback === "function") callback(err);
      }
    }
    function onError(sender, err, cb) {
      callCallbacks(sender, err, cb);
      sender.onerror(err);
    }
  }
});

// ../../node_modules/ws/lib/event-target.js
var require_event_target = __commonJS({
  "../../node_modules/ws/lib/event-target.js"(exports, module) {
    "use strict";
    var { kForOnEventAttribute, kListener } = require_constants();
    var kCode = /* @__PURE__ */ Symbol("kCode");
    var kData = /* @__PURE__ */ Symbol("kData");
    var kError = /* @__PURE__ */ Symbol("kError");
    var kMessage = /* @__PURE__ */ Symbol("kMessage");
    var kReason = /* @__PURE__ */ Symbol("kReason");
    var kTarget = /* @__PURE__ */ Symbol("kTarget");
    var kType = /* @__PURE__ */ Symbol("kType");
    var kWasClean = /* @__PURE__ */ Symbol("kWasClean");
    var Event2 = class {
      /**
       * Create a new `Event`.
       *
       * @param {String} type The name of the event
       * @throws {TypeError} If the `type` argument is not specified
       */
      constructor(type) {
        this[kTarget] = null;
        this[kType] = type;
      }
      /**
       * @type {*}
       */
      get target() {
        return this[kTarget];
      }
      /**
       * @type {String}
       */
      get type() {
        return this[kType];
      }
    };
    Object.defineProperty(Event2.prototype, "target", { enumerable: true });
    Object.defineProperty(Event2.prototype, "type", { enumerable: true });
    var CloseEvent = class extends Event2 {
      /**
       * Create a new `CloseEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {Number} [options.code=0] The status code explaining why the
       *     connection was closed
       * @param {String} [options.reason=''] A human-readable string explaining why
       *     the connection was closed
       * @param {Boolean} [options.wasClean=false] Indicates whether or not the
       *     connection was cleanly closed
       */
      constructor(type, options = {}) {
        super(type);
        this[kCode] = options.code === void 0 ? 0 : options.code;
        this[kReason] = options.reason === void 0 ? "" : options.reason;
        this[kWasClean] = options.wasClean === void 0 ? false : options.wasClean;
      }
      /**
       * @type {Number}
       */
      get code() {
        return this[kCode];
      }
      /**
       * @type {String}
       */
      get reason() {
        return this[kReason];
      }
      /**
       * @type {Boolean}
       */
      get wasClean() {
        return this[kWasClean];
      }
    };
    Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
    var ErrorEvent = class extends Event2 {
      /**
       * Create a new `ErrorEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.error=null] The error that generated this event
       * @param {String} [options.message=''] The error message
       */
      constructor(type, options = {}) {
        super(type);
        this[kError] = options.error === void 0 ? null : options.error;
        this[kMessage] = options.message === void 0 ? "" : options.message;
      }
      /**
       * @type {*}
       */
      get error() {
        return this[kError];
      }
      /**
       * @type {String}
       */
      get message() {
        return this[kMessage];
      }
    };
    Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
    Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
    var MessageEvent2 = class extends Event2 {
      /**
       * Create a new `MessageEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.data=null] The message content
       */
      constructor(type, options = {}) {
        super(type);
        this[kData] = options.data === void 0 ? null : options.data;
      }
      /**
       * @type {*}
       */
      get data() {
        return this[kData];
      }
    };
    Object.defineProperty(MessageEvent2.prototype, "data", { enumerable: true });
    var EventTarget2 = {
      /**
       * Register an event listener.
       *
       * @param {String} type A string representing the event type to listen for
       * @param {(Function|Object)} handler The listener to add
       * @param {Object} [options] An options object specifies characteristics about
       *     the event listener
       * @param {Boolean} [options.once=false] A `Boolean` indicating that the
       *     listener should be invoked at most once after being added. If `true`,
       *     the listener would be automatically removed when invoked.
       * @public
       */
      addEventListener(type, handler, options = {}) {
        for (const listener of this.listeners(type)) {
          if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            return;
          }
        }
        let wrapper;
        if (type === "message") {
          wrapper = function onMessage(data, isBinary) {
            const event = new MessageEvent2("message", {
              data: isBinary ? data : data.toString()
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "close") {
          wrapper = function onClose(code, message) {
            const event = new CloseEvent("close", {
              code,
              reason: message.toString(),
              wasClean: this._closeFrameReceived && this._closeFrameSent
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "error") {
          wrapper = function onError(error) {
            const event = new ErrorEvent("error", {
              error,
              message: error.message
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "open") {
          wrapper = function onOpen() {
            const event = new Event2("open");
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else {
          return;
        }
        wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
        wrapper[kListener] = handler;
        if (options.once) {
          this.once(type, wrapper);
        } else {
          this.on(type, wrapper);
        }
      },
      /**
       * Remove an event listener.
       *
       * @param {String} type A string representing the event type to remove
       * @param {(Function|Object)} handler The listener to remove
       * @public
       */
      removeEventListener(type, handler) {
        for (const listener of this.listeners(type)) {
          if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            this.removeListener(type, listener);
            break;
          }
        }
      }
    };
    module.exports = {
      CloseEvent,
      ErrorEvent,
      Event: Event2,
      EventTarget: EventTarget2,
      MessageEvent: MessageEvent2
    };
    function callListener(listener, thisArg, event) {
      if (typeof listener === "object" && listener.handleEvent) {
        listener.handleEvent.call(listener, event);
      } else {
        listener.call(thisArg, event);
      }
    }
  }
});

// ../../node_modules/ws/lib/extension.js
var require_extension = __commonJS({
  "../../node_modules/ws/lib/extension.js"(exports, module) {
    "use strict";
    var { tokenChars } = require_validation();
    function push(dest, name, elem) {
      if (dest[name] === void 0) dest[name] = [elem];
      else dest[name].push(elem);
    }
    function parse(header) {
      const offers = /* @__PURE__ */ Object.create(null);
      let params = /* @__PURE__ */ Object.create(null);
      let mustUnescape = false;
      let isEscaping = false;
      let inQuotes = false;
      let extensionName;
      let paramName;
      let start = -1;
      let code = -1;
      let end = -1;
      let i = 0;
      for (; i < header.length; i++) {
        code = header.charCodeAt(i);
        if (extensionName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (i !== 0 && (code === 32 || code === 9)) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            const name = header.slice(start, end);
            if (code === 44) {
              push(offers, name, params);
              params = /* @__PURE__ */ Object.create(null);
            } else {
              extensionName = name;
            }
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else if (paramName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (code === 32 || code === 9) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            push(params, header.slice(start, end), true);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            start = end = -1;
          } else if (code === 61 && start !== -1 && end === -1) {
            paramName = header.slice(start, i);
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else {
          if (isEscaping) {
            if (tokenChars[code] !== 1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (start === -1) start = i;
            else if (!mustUnescape) mustUnescape = true;
            isEscaping = false;
          } else if (inQuotes) {
            if (tokenChars[code] === 1) {
              if (start === -1) start = i;
            } else if (code === 34 && start !== -1) {
              inQuotes = false;
              end = i;
            } else if (code === 92) {
              isEscaping = true;
            } else {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
          } else if (code === 34 && header.charCodeAt(i - 1) === 61) {
            inQuotes = true;
          } else if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (start !== -1 && (code === 32 || code === 9)) {
            if (end === -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            let value = header.slice(start, end);
            if (mustUnescape) {
              value = value.replace(/\\/g, "");
              mustUnescape = false;
            }
            push(params, paramName, value);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            paramName = void 0;
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        }
      }
      if (start === -1 || inQuotes || code === 32 || code === 9) {
        throw new SyntaxError("Unexpected end of input");
      }
      if (end === -1) end = i;
      const token = header.slice(start, end);
      if (extensionName === void 0) {
        push(offers, token, params);
      } else {
        if (paramName === void 0) {
          push(params, token, true);
        } else if (mustUnescape) {
          push(params, paramName, token.replace(/\\/g, ""));
        } else {
          push(params, paramName, token);
        }
        push(offers, extensionName, params);
      }
      return offers;
    }
    function format(extensions) {
      return Object.keys(extensions).map((extension2) => {
        let configurations = extensions[extension2];
        if (!Array.isArray(configurations)) configurations = [configurations];
        return configurations.map((params) => {
          return [extension2].concat(
            Object.keys(params).map((k) => {
              let values = params[k];
              if (!Array.isArray(values)) values = [values];
              return values.map((v) => v === true ? k : `${k}=${v}`).join("; ");
            })
          ).join("; ");
        }).join(", ");
      }).join(", ");
    }
    module.exports = { format, parse };
  }
});

// ../../node_modules/ws/lib/websocket.js
var require_websocket = __commonJS({
  "../../node_modules/ws/lib/websocket.js"(exports, module) {
    "use strict";
    var EventEmitter = __require("events");
    var https = __require("https");
    var http = __require("http");
    var net = __require("net");
    var querystring = __require("querystring");
    var tls = __require("tls");
    var { randomBytes: randomBytes2, createHash } = __require("crypto");
    var { Duplex, Readable } = __require("stream");
    var { URL: URL2 } = __require("url");
    var PerMessageDeflate2 = require_permessage_deflate();
    var Receiver2 = require_receiver();
    var Sender2 = require_sender();
    var { isBlob } = require_validation();
    var {
      BINARY_TYPES,
      CLOSE_TIMEOUT,
      EMPTY_BUFFER,
      GUID,
      kForOnEventAttribute,
      kListener,
      kStatusCode,
      kWebSocket,
      NOOP
    } = require_constants();
    var {
      EventTarget: { addEventListener, removeEventListener }
    } = require_event_target();
    var { format, parse } = require_extension();
    var { toBuffer } = require_buffer_util();
    var kAborted = /* @__PURE__ */ Symbol("kAborted");
    var protocolVersions = [8, 13];
    var readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
    var subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;
    var WebSocket3 = class _WebSocket extends EventEmitter {
      /**
       * Create a new `WebSocket`.
       *
       * @param {(String|URL)} address The URL to which to connect
       * @param {(String|String[])} [protocols] The subprotocols
       * @param {Object} [options] Connection options
       */
      constructor(address, protocols, options) {
        super();
        this._binaryType = BINARY_TYPES[0];
        this._closeCode = 1006;
        this._closeFrameReceived = false;
        this._closeFrameSent = false;
        this._closeMessage = EMPTY_BUFFER;
        this._closeTimer = null;
        this._errorEmitted = false;
        this._extensions = {};
        this._paused = false;
        this._protocol = "";
        this._readyState = _WebSocket.CONNECTING;
        this._receiver = null;
        this._sender = null;
        this._socket = null;
        if (address !== null) {
          this._bufferedAmount = 0;
          this._isServer = false;
          this._redirects = 0;
          if (protocols === void 0) {
            if (!options || options.protocols === void 0) {
              protocols = [];
            } else if (Array.isArray(options.protocols)) {
              protocols = options.protocols;
            } else {
              protocols = [options.protocols];
            }
          } else if (!Array.isArray(protocols)) {
            if (typeof protocols === "object" && protocols !== null) {
              options = protocols;
              if (options.protocols === void 0) {
                protocols = [];
              } else if (Array.isArray(options.protocols)) {
                protocols = options.protocols;
              } else {
                protocols = [options.protocols];
              }
            } else {
              protocols = [protocols];
            }
          }
          options = initAsClient(this, address, protocols, options);
        } else {
          this._isServer = true;
        }
        if (options.autoPong) {
          this._autoPong = true;
          this._autoPongComplete = () => autoPongComplete(this);
          this._pendingAutoPongs = 0;
          this._maxPendingAutoPongs = options.maxPendingAutoPongs | 0;
        }
        this._closeTimeout = options.closeTimeout;
      }
      /**
       * For historical reasons, the custom "nodebuffer" type is used by the default
       * instead of "blob".
       *
       * @type {String}
       */
      get binaryType() {
        return this._binaryType;
      }
      set binaryType(type) {
        if (!BINARY_TYPES.includes(type)) return;
        this._binaryType = type;
        if (this._receiver) this._receiver._binaryType = type;
      }
      /**
       * @type {Number}
       */
      get bufferedAmount() {
        if (!this._socket) return this._bufferedAmount;
        return this._socket._writableState.length + this._sender._bufferedBytes;
      }
      /**
       * @type {String}
       */
      get extensions() {
        return Object.keys(this._extensions).join();
      }
      /**
       * @type {Boolean}
       */
      get isPaused() {
        return this._paused;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onclose() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onerror() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onopen() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onmessage() {
        return null;
      }
      /**
       * @type {String}
       */
      get protocol() {
        return this._protocol;
      }
      /**
       * @type {Number}
       */
      get readyState() {
        return this._readyState;
      }
      /**
       * @type {String}
       */
      get url() {
        return this._url;
      }
      /**
       * Set up the socket and the internal resources.
       *
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Object} options Options object
       * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message size
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @private
       */
      setSocket(socket, head, options) {
        const receiver = new Receiver2({
          allowSynchronousEvents: options.allowSynchronousEvents,
          binaryType: this.binaryType,
          extensions: this._extensions,
          isServer: this._isServer,
          maxBufferedChunks: options.maxBufferedChunks,
          maxFragments: options.maxFragments,
          maxPayload: options.maxPayload,
          skipUTF8Validation: options.skipUTF8Validation
        });
        const sender = new Sender2(socket, this._extensions, options.generateMask);
        this._receiver = receiver;
        this._sender = sender;
        this._socket = socket;
        receiver[kWebSocket] = this;
        sender[kWebSocket] = this;
        socket[kWebSocket] = this;
        receiver.on("conclude", receiverOnConclude);
        receiver.on("drain", receiverOnDrain);
        receiver.on("error", receiverOnError);
        receiver.on("message", receiverOnMessage);
        receiver.on("ping", receiverOnPing);
        receiver.on("pong", receiverOnPong);
        sender.onerror = senderOnError;
        if (socket.setTimeout) socket.setTimeout(0);
        if (socket.setNoDelay) socket.setNoDelay();
        if (head.length > 0) socket.unshift(head);
        socket.on("close", socketOnClose);
        socket.on("data", socketOnData);
        socket.on("end", socketOnEnd);
        socket.on("error", socketOnError);
        this._readyState = _WebSocket.OPEN;
        this.emit("open");
      }
      /**
       * Emit the `'close'` event.
       *
       * @private
       */
      emitClose() {
        if (!this._socket) {
          this._readyState = _WebSocket.CLOSED;
          this.emit("close", this._closeCode, this._closeMessage);
          return;
        }
        if (this._extensions[PerMessageDeflate2.extensionName]) {
          this._extensions[PerMessageDeflate2.extensionName].cleanup();
        }
        this._receiver.removeAllListeners();
        this._readyState = _WebSocket.CLOSED;
        this.emit("close", this._closeCode, this._closeMessage);
      }
      /**
       * Start a closing handshake.
       *
       *          +----------+   +-----------+   +----------+
       *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
       *    |     +----------+   +-----------+   +----------+     |
       *          +----------+   +-----------+         |
       * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
       *          +----------+   +-----------+   |
       *    |           |                        |   +---+        |
       *                +------------------------+-->|fin| - - - -
       *    |         +---+                      |   +---+
       *     - - - - -|fin|<---------------------+
       *              +---+
       *
       * @param {Number} [code] Status code explaining why the connection is closing
       * @param {(String|Buffer)} [data] The reason why the connection is
       *     closing
       * @public
       */
      close(code, data) {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this.readyState === _WebSocket.CLOSING) {
          if (this._closeFrameSent && (this._closeFrameReceived || this._receiver._writableState.errorEmitted)) {
            this._socket.end();
          }
          return;
        }
        this._sender.close(code, data, !this._isServer, (err) => {
          if (err) return;
          this._closeFrameSent = true;
          if (this._closeFrameReceived || this._receiver._writableState.errorEmitted) {
            this._socket.end();
          }
        });
        this._readyState = _WebSocket.CLOSING;
        setCloseTimer(this);
      }
      /**
       * Pause the socket.
       *
       * @public
       */
      pause() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = true;
        this._socket.pause();
      }
      /**
       * Send a ping.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the ping is sent
       * @public
       */
      ping(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.ping(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Send a pong.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the pong is sent
       * @public
       */
      pong(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.pong(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Resume the socket.
       *
       * @public
       */
      resume() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = false;
        if (!this._receiver._writableState.needDrain) this._socket.resume();
      }
      /**
       * Send a data message.
       *
       * @param {*} data The message to send
       * @param {Object} [options] Options object
       * @param {Boolean} [options.binary] Specifies whether `data` is binary or
       *     text
       * @param {Boolean} [options.compress] Specifies whether or not to compress
       *     `data`
       * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when data is written out
       * @public
       */
      send(data, options, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof options === "function") {
          cb = options;
          options = {};
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        const opts = {
          binary: typeof data !== "string",
          mask: !this._isServer,
          compress: true,
          fin: true,
          ...options
        };
        if (!this._extensions[PerMessageDeflate2.extensionName]) {
          opts.compress = false;
        }
        this._sender.send(data || EMPTY_BUFFER, opts, cb);
      }
      /**
       * Forcibly close the connection.
       *
       * @public
       */
      terminate() {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this._socket) {
          this._readyState = _WebSocket.CLOSING;
          this._socket.destroy();
        }
      }
    };
    Object.defineProperty(WebSocket3, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket3.prototype, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket3, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket3.prototype, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket3, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket3.prototype, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket3, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    Object.defineProperty(WebSocket3.prototype, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    [
      "binaryType",
      "bufferedAmount",
      "extensions",
      "isPaused",
      "protocol",
      "readyState",
      "url"
    ].forEach((property) => {
      Object.defineProperty(WebSocket3.prototype, property, { enumerable: true });
    });
    ["open", "error", "close", "message"].forEach((method) => {
      Object.defineProperty(WebSocket3.prototype, `on${method}`, {
        enumerable: true,
        get() {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) return listener[kListener];
          }
          return null;
        },
        set(handler) {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) {
              this.removeListener(method, listener);
              break;
            }
          }
          if (typeof handler !== "function") return;
          this.addEventListener(method, handler, {
            [kForOnEventAttribute]: true
          });
        }
      });
    });
    WebSocket3.prototype.addEventListener = addEventListener;
    WebSocket3.prototype.removeEventListener = removeEventListener;
    module.exports = WebSocket3;
    function initAsClient(websocket, address, protocols, options) {
      const opts = {
        allowSynchronousEvents: true,
        autoPong: true,
        closeTimeout: CLOSE_TIMEOUT,
        protocolVersion: protocolVersions[1],
        maxBufferedChunks: 256 * 1024,
        maxFragments: 16 * 1024,
        maxPayload: 100 * 1024 * 1024,
        maxPendingAutoPongs: 60,
        skipUTF8Validation: false,
        perMessageDeflate: true,
        followRedirects: false,
        maxRedirects: 10,
        ...options,
        socketPath: void 0,
        hostname: void 0,
        protocol: void 0,
        protocols: void 0,
        timeout: void 0,
        method: "GET",
        host: void 0,
        path: void 0,
        port: void 0
      };
      if (!protocolVersions.includes(opts.protocolVersion)) {
        throw new RangeError(
          `Unsupported protocol version: ${opts.protocolVersion} (supported versions: ${protocolVersions.join(", ")})`
        );
      }
      let parsedUrl;
      if (address instanceof URL2) {
        parsedUrl = address;
      } else {
        try {
          parsedUrl = new URL2(address);
        } catch {
          throw new SyntaxError(`Invalid URL: ${address}`);
        }
      }
      if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
        parsedUrl = new URL2(parsedUrl);
        parsedUrl.protocol = parsedUrl.protocol === "http:" ? "ws:" : "wss:";
      }
      websocket._url = parsedUrl.href;
      const isSecure = parsedUrl.protocol === "wss:";
      const isIpcUrl = parsedUrl.protocol === "ws+unix:";
      let invalidUrlMessage;
      if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
        invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
      } else if (isIpcUrl && !parsedUrl.pathname) {
        invalidUrlMessage = "The URL's pathname is empty";
      } else if (parsedUrl.hash) {
        invalidUrlMessage = "The URL contains a fragment identifier";
      }
      if (invalidUrlMessage) {
        const err = new SyntaxError(invalidUrlMessage);
        if (websocket._redirects === 0) {
          throw err;
        } else {
          emitErrorAndClose(websocket, err);
          return;
        }
      }
      const defaultPort = isSecure ? 443 : 80;
      const key = randomBytes2(16).toString("base64");
      const request = isSecure ? https.request : http.request;
      const protocolSet = /* @__PURE__ */ new Set();
      let perMessageDeflate;
      opts.createConnection = opts.createConnection || (isSecure ? tlsConnect : netConnect);
      opts.defaultPort = opts.defaultPort || defaultPort;
      opts.port = parsedUrl.port || defaultPort;
      opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname;
      opts.headers = {
        ...opts.headers,
        "Sec-WebSocket-Version": opts.protocolVersion,
        "Sec-WebSocket-Key": key,
        Connection: "Upgrade",
        Upgrade: "websocket"
      };
      opts.path = parsedUrl.pathname + parsedUrl.search;
      opts.timeout = opts.handshakeTimeout;
      if (opts.perMessageDeflate) {
        perMessageDeflate = new PerMessageDeflate2({
          ...opts.perMessageDeflate,
          isServer: false,
          maxPayload: opts.maxPayload
        });
        opts.headers["Sec-WebSocket-Extensions"] = format({
          [PerMessageDeflate2.extensionName]: perMessageDeflate.offer()
        });
      }
      if (protocols.length) {
        for (const protocol of protocols) {
          if (typeof protocol !== "string" || !subprotocolRegex.test(protocol) || protocolSet.has(protocol)) {
            throw new SyntaxError(
              "An invalid or duplicated subprotocol was specified"
            );
          }
          protocolSet.add(protocol);
        }
        opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
      }
      if (opts.origin) {
        if (opts.protocolVersion < 13) {
          opts.headers["Sec-WebSocket-Origin"] = opts.origin;
        } else {
          opts.headers.Origin = opts.origin;
        }
      }
      if (parsedUrl.username || parsedUrl.password) {
        const username = querystring.unescape(parsedUrl.username);
        const password = querystring.unescape(parsedUrl.password);
        opts.auth = `${username}:${password}`;
      }
      if (isIpcUrl) {
        const i = opts.path.indexOf(":");
        if (i === -1) {
          opts.socketPath = opts.path;
          opts.path = "";
        } else {
          opts.socketPath = opts.path.slice(0, i);
          opts.path = opts.path.slice(i + 1);
        }
      }
      let req;
      if (opts.followRedirects) {
        if (websocket._redirects === 0) {
          websocket._originalIpc = isIpcUrl;
          websocket._originalSecure = isSecure;
          websocket._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
          const headers = options && options.headers;
          options = { ...options, headers: {} };
          if (headers) {
            for (const [key2, value] of Object.entries(headers)) {
              options.headers[key2.toLowerCase()] = value;
            }
          }
        } else if (websocket.listenerCount("redirect") === 0) {
          const isSameHost = isIpcUrl ? websocket._originalIpc ? opts.socketPath === websocket._originalHostOrSocketPath : false : websocket._originalIpc ? false : parsedUrl.host === websocket._originalHostOrSocketPath;
          if (!isSameHost || websocket._originalSecure && !isSecure) {
            delete opts.headers.authorization;
            delete opts.headers.cookie;
            if (!isSameHost) delete opts.headers.host;
            opts.auth = void 0;
          }
        }
        if (opts.auth && !options.headers.authorization) {
          options.headers.authorization = "Basic " + Buffer.from(opts.auth).toString("base64");
        }
        req = websocket._req = request(opts);
        if (websocket._redirects) {
          websocket.emit("redirect", websocket.url, req);
        }
      } else {
        req = websocket._req = request(opts);
      }
      if (opts.timeout) {
        req.on("timeout", () => {
          abortHandshake(websocket, req, "Opening handshake has timed out");
        });
      }
      req.on("error", (err) => {
        if (req === null || req[kAborted]) return;
        req = websocket._req = null;
        emitErrorAndClose(websocket, err);
      });
      req.on("response", (res) => {
        const location = res.headers.location;
        const statusCode = res.statusCode;
        if (location && opts.followRedirects && statusCode >= 300 && statusCode < 400) {
          if (++websocket._redirects > opts.maxRedirects) {
            abortHandshake(websocket, req, "Maximum redirects exceeded");
            return;
          }
          req.abort();
          let addr;
          try {
            addr = new URL2(location, address);
          } catch (e) {
            const err = new SyntaxError(`Invalid URL: ${location}`);
            emitErrorAndClose(websocket, err);
            return;
          }
          initAsClient(websocket, addr, protocols, options);
        } else if (!websocket.emit("unexpected-response", req, res)) {
          abortHandshake(
            websocket,
            req,
            `Unexpected server response: ${res.statusCode}`
          );
        }
      });
      req.on("upgrade", (res, socket, head) => {
        websocket.emit("upgrade", res);
        if (websocket.readyState !== WebSocket3.CONNECTING) return;
        req = websocket._req = null;
        const upgrade = res.headers.upgrade;
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          abortHandshake(websocket, socket, "Invalid Upgrade header");
          return;
        }
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        if (res.headers["sec-websocket-accept"] !== digest) {
          abortHandshake(websocket, socket, "Invalid Sec-WebSocket-Accept header");
          return;
        }
        const serverProt = res.headers["sec-websocket-protocol"];
        let protError;
        if (serverProt !== void 0) {
          if (!protocolSet.size) {
            protError = "Server sent a subprotocol but none was requested";
          } else if (!protocolSet.has(serverProt)) {
            protError = "Server sent an invalid subprotocol";
          }
        } else if (protocolSet.size) {
          protError = "Server sent no subprotocol";
        }
        if (protError) {
          abortHandshake(websocket, socket, protError);
          return;
        }
        if (serverProt) websocket._protocol = serverProt;
        const secWebSocketExtensions = res.headers["sec-websocket-extensions"];
        if (secWebSocketExtensions !== void 0) {
          if (!perMessageDeflate) {
            const message = "Server sent a Sec-WebSocket-Extensions header but no extension was requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          let extensions;
          try {
            extensions = parse(secWebSocketExtensions);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          const extensionNames = Object.keys(extensions);
          if (extensionNames.length !== 1 || extensionNames[0] !== PerMessageDeflate2.extensionName) {
            const message = "Server indicated an extension that was not requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          try {
            perMessageDeflate.accept(extensions[PerMessageDeflate2.extensionName]);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          websocket._extensions[PerMessageDeflate2.extensionName] = perMessageDeflate;
        }
        websocket.setSocket(socket, head, {
          allowSynchronousEvents: opts.allowSynchronousEvents,
          generateMask: opts.generateMask,
          maxBufferedChunks: opts.maxBufferedChunks,
          maxFragments: opts.maxFragments,
          maxPayload: opts.maxPayload,
          skipUTF8Validation: opts.skipUTF8Validation
        });
      });
      if (opts.finishRequest) {
        opts.finishRequest(req, websocket);
      } else {
        req.end();
      }
      return opts;
    }
    function emitErrorAndClose(websocket, err) {
      websocket._readyState = WebSocket3.CLOSING;
      websocket._errorEmitted = true;
      websocket.emit("error", err);
      websocket.emitClose();
    }
    function netConnect(options) {
      options.path = options.socketPath;
      return net.connect(options);
    }
    function tlsConnect(options) {
      options.path = void 0;
      if (!options.servername && options.servername !== "") {
        options.servername = net.isIP(options.host) ? "" : options.host;
      }
      return tls.connect(options);
    }
    function abortHandshake(websocket, stream, message) {
      websocket._readyState = WebSocket3.CLOSING;
      const err = new Error(message);
      Error.captureStackTrace(err, abortHandshake);
      if (stream.setHeader) {
        stream[kAborted] = true;
        stream.abort();
        if (stream.socket && !stream.socket.destroyed) {
          stream.socket.destroy();
        }
        process.nextTick(emitErrorAndClose, websocket, err);
      } else {
        stream.destroy(err);
        stream.once("error", websocket.emit.bind(websocket, "error"));
        stream.once("close", websocket.emitClose.bind(websocket));
      }
    }
    function sendAfterClose(websocket, data, cb) {
      if (data) {
        const length = isBlob(data) ? data.size : toBuffer(data).length;
        if (websocket._socket) websocket._sender._bufferedBytes += length;
        else websocket._bufferedAmount += length;
      }
      if (cb) {
        const err = new Error(
          `WebSocket is not open: readyState ${websocket.readyState} (${readyStates[websocket.readyState]})`
        );
        process.nextTick(cb, err);
      }
    }
    function receiverOnConclude(code, reason) {
      const websocket = this[kWebSocket];
      websocket._closeFrameReceived = true;
      websocket._closeCode = code;
      if (reason.length === 0) {
        websocket._closeMessage = EMPTY_BUFFER;
      } else {
        websocket._closeMessage = Buffer.allocUnsafeSlow(reason.length);
        websocket._closeMessage.set(reason);
      }
      if (websocket._socket[kWebSocket] === void 0) return;
      websocket._socket.removeListener("data", socketOnData);
      process.nextTick(resume, websocket._socket);
      if (code === 1005) websocket.close();
      else websocket.close(code, reason);
    }
    function receiverOnDrain() {
      const websocket = this[kWebSocket];
      if (!websocket.isPaused) websocket._socket.resume();
    }
    function receiverOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket._socket[kWebSocket] !== void 0) {
        websocket._socket.removeListener("data", socketOnData);
        process.nextTick(resume, websocket._socket);
        websocket.close(err[kStatusCode]);
      }
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function receiverOnFinish() {
      this[kWebSocket].emitClose();
    }
    function receiverOnMessage(data, isBinary) {
      this[kWebSocket].emit("message", data, isBinary);
    }
    function receiverOnPing(data) {
      const websocket = this[kWebSocket];
      if (websocket._autoPong && websocket.readyState === WebSocket3.OPEN) {
        if (websocket._maxPendingAutoPongs > 0 && websocket._pendingAutoPongs >= websocket._maxPendingAutoPongs) {
          websocket.terminate();
        } else {
          websocket._pendingAutoPongs++;
          websocket.pong(data, !this._isServer, websocket._autoPongComplete);
        }
      }
      websocket.emit("ping", data);
    }
    function autoPongComplete(websocket) {
      websocket._pendingAutoPongs--;
    }
    function receiverOnPong(data) {
      this[kWebSocket].emit("pong", data);
    }
    function resume(stream) {
      stream.resume();
    }
    function senderOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket.readyState === WebSocket3.CLOSED) return;
      if (websocket.readyState === WebSocket3.OPEN) {
        websocket._readyState = WebSocket3.CLOSING;
        setCloseTimer(websocket);
      }
      this._socket.end();
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function setCloseTimer(websocket) {
      websocket._closeTimer = setTimeout(
        websocket._socket.destroy.bind(websocket._socket),
        websocket._closeTimeout
      );
    }
    function socketOnClose() {
      const websocket = this[kWebSocket];
      this.removeListener("close", socketOnClose);
      this.removeListener("data", socketOnData);
      this.removeListener("end", socketOnEnd);
      websocket._readyState = WebSocket3.CLOSING;
      if (!this._readableState.endEmitted && !websocket._closeFrameReceived && !websocket._receiver._writableState.errorEmitted && this._readableState.length !== 0) {
        const chunk = this.read(this._readableState.length);
        websocket._receiver.write(chunk);
      }
      websocket._receiver.end();
      this[kWebSocket] = void 0;
      clearTimeout(websocket._closeTimer);
      if (websocket._receiver._writableState.finished || websocket._receiver._writableState.errorEmitted) {
        websocket.emitClose();
      } else {
        websocket._receiver.on("error", receiverOnFinish);
        websocket._receiver.on("finish", receiverOnFinish);
      }
    }
    function socketOnData(chunk) {
      if (!this[kWebSocket]._receiver.write(chunk)) {
        this.pause();
      }
    }
    function socketOnEnd() {
      const websocket = this[kWebSocket];
      websocket._readyState = WebSocket3.CLOSING;
      websocket._receiver.end();
      this.end();
    }
    function socketOnError() {
      const websocket = this[kWebSocket];
      this.removeListener("error", socketOnError);
      this.on("error", NOOP);
      if (websocket) {
        websocket._readyState = WebSocket3.CLOSING;
        this.destroy();
      }
    }
  }
});

// ../../node_modules/ws/lib/stream.js
var require_stream = __commonJS({
  "../../node_modules/ws/lib/stream.js"(exports, module) {
    "use strict";
    var WebSocket3 = require_websocket();
    var { Duplex } = __require("stream");
    function emitClose(stream) {
      stream.emit("close");
    }
    function duplexOnEnd() {
      if (!this.destroyed && this._writableState.finished) {
        this.destroy();
      }
    }
    function duplexOnError(err) {
      this.removeListener("error", duplexOnError);
      this.destroy();
      if (this.listenerCount("error") === 0) {
        this.emit("error", err);
      }
    }
    function createWebSocketStream2(ws, options) {
      let terminateOnDestroy = true;
      const duplex = new Duplex({
        ...options,
        autoDestroy: false,
        emitClose: false,
        objectMode: false,
        writableObjectMode: false
      });
      ws.on("message", function message(msg, isBinary) {
        const data = !isBinary && duplex._readableState.objectMode ? msg.toString() : msg;
        if (!duplex.push(data)) ws.pause();
      });
      ws.once("error", function error(err) {
        if (duplex.destroyed) return;
        terminateOnDestroy = false;
        duplex.destroy(err);
      });
      ws.once("close", function close() {
        if (duplex.destroyed) return;
        duplex.push(null);
      });
      duplex._destroy = function(err, callback) {
        if (ws.readyState === ws.CLOSED) {
          callback(err);
          process.nextTick(emitClose, duplex);
          return;
        }
        let called = false;
        ws.once("error", function error(err2) {
          called = true;
          callback(err2);
        });
        ws.once("close", function close() {
          if (!called) callback(err);
          process.nextTick(emitClose, duplex);
        });
        if (terminateOnDestroy) ws.terminate();
      };
      duplex._final = function(callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._final(callback);
          });
          return;
        }
        if (ws._socket === null) return;
        if (ws._socket._writableState.finished) {
          callback();
          if (duplex._readableState.endEmitted) duplex.destroy();
        } else {
          ws._socket.once("finish", function finish() {
            callback();
          });
          ws.close();
        }
      };
      duplex._read = function() {
        if (ws.isPaused) ws.resume();
      };
      duplex._write = function(chunk, encoding, callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._write(chunk, encoding, callback);
          });
          return;
        }
        ws.send(chunk, callback);
      };
      duplex.on("end", duplexOnEnd);
      duplex.on("error", duplexOnError);
      return duplex;
    }
    module.exports = createWebSocketStream2;
  }
});

// ../../node_modules/ws/lib/subprotocol.js
var require_subprotocol = __commonJS({
  "../../node_modules/ws/lib/subprotocol.js"(exports, module) {
    "use strict";
    var { tokenChars } = require_validation();
    function parse(header) {
      const protocols = /* @__PURE__ */ new Set();
      let start = -1;
      let end = -1;
      let i = 0;
      for (i; i < header.length; i++) {
        const code = header.charCodeAt(i);
        if (end === -1 && tokenChars[code] === 1) {
          if (start === -1) start = i;
        } else if (i !== 0 && (code === 32 || code === 9)) {
          if (end === -1 && start !== -1) end = i;
        } else if (code === 44) {
          if (start === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          const protocol2 = header.slice(start, end);
          if (protocols.has(protocol2)) {
            throw new SyntaxError(`The "${protocol2}" subprotocol is duplicated`);
          }
          protocols.add(protocol2);
          start = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      }
      if (start === -1 || end !== -1) {
        throw new SyntaxError("Unexpected end of input");
      }
      const protocol = header.slice(start, i);
      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }
      protocols.add(protocol);
      return protocols;
    }
    module.exports = { parse };
  }
});

// ../../node_modules/ws/lib/websocket-server.js
var require_websocket_server = __commonJS({
  "../../node_modules/ws/lib/websocket-server.js"(exports, module) {
    "use strict";
    var EventEmitter = __require("events");
    var http = __require("http");
    var { Duplex } = __require("stream");
    var { createHash } = __require("crypto");
    var extension2 = require_extension();
    var PerMessageDeflate2 = require_permessage_deflate();
    var subprotocol2 = require_subprotocol();
    var WebSocket3 = require_websocket();
    var { CLOSE_TIMEOUT, GUID, kWebSocket } = require_constants();
    var keyRegex = /^[+/0-9A-Za-z]{22}==$/;
    var RUNNING = 0;
    var CLOSING = 1;
    var CLOSED = 2;
    var WebSocketServer2 = class extends EventEmitter {
      /**
       * Create a `WebSocketServer` instance.
       *
       * @param {Object} options Configuration options
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Boolean} [options.autoPong=true] Specifies whether or not to
       *     automatically send a pong in response to a ping
       * @param {Number} [options.backlog=511] The maximum length of the queue of
       *     pending connections
       * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
       *     track clients
       * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to
       *     wait for the closing handshake to finish after `websocket.close()` is
       *     called
       * @param {Function} [options.handleProtocols] A hook to handle protocols
       * @param {String} [options.host] The hostname where to bind the server
       * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=16384] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=104857600] The maximum allowed message
       *     size
       * @param {Number} [options.maxPendingAutoPongs=60] The maximum number of
       *     pending automatic pongs
       * @param {Boolean} [options.noServer=false] Enable no server mode
       * @param {String} [options.path] Accept only connections matching this path
       * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
       *     permessage-deflate
       * @param {Number} [options.port] The port where to bind the server
       * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
       *     server to use
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @param {Function} [options.verifyClient] A hook to reject connections
       * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
       *     class to use. It must be the `WebSocket` class or class that extends it
       * @param {Function} [callback] A listener for the `listening` event
       */
      constructor(options, callback) {
        super();
        options = {
          allowSynchronousEvents: true,
          autoPong: true,
          maxBufferedChunks: 256 * 1024,
          maxFragments: 16 * 1024,
          maxPayload: 100 * 1024 * 1024,
          maxPendingAutoPongs: 60,
          skipUTF8Validation: false,
          perMessageDeflate: false,
          handleProtocols: null,
          clientTracking: true,
          closeTimeout: CLOSE_TIMEOUT,
          verifyClient: null,
          noServer: false,
          backlog: null,
          // use default (511 as implemented in net.js)
          server: null,
          host: null,
          path: null,
          port: null,
          WebSocket: WebSocket3,
          ...options
        };
        if (options.port == null && !options.server && !options.noServer || options.port != null && (options.server || options.noServer) || options.server && options.noServer) {
          throw new TypeError(
            'One and only one of the "port", "server", or "noServer" options must be specified'
          );
        }
        if (options.port != null) {
          this._server = http.createServer((req, res) => {
            const body = http.STATUS_CODES[426];
            res.writeHead(426, {
              "Content-Length": body.length,
              "Content-Type": "text/plain"
            });
            res.end(body);
          });
          this._server.listen(
            options.port,
            options.host,
            options.backlog,
            callback
          );
        } else if (options.server) {
          this._server = options.server;
        }
        if (this._server) {
          const emitConnection = this.emit.bind(this, "connection");
          this._removeListeners = addListeners(this._server, {
            listening: this.emit.bind(this, "listening"),
            error: this.emit.bind(this, "error"),
            upgrade: (req, socket, head) => {
              this.handleUpgrade(req, socket, head, emitConnection);
            }
          });
        }
        if (options.perMessageDeflate === true) options.perMessageDeflate = {};
        if (options.clientTracking) {
          this.clients = /* @__PURE__ */ new Set();
          this._shouldEmitClose = false;
        }
        this.options = options;
        this._state = RUNNING;
      }
      /**
       * Returns the bound address, the address family name, and port of the server
       * as reported by the operating system if listening on an IP socket.
       * If the server is listening on a pipe or UNIX domain socket, the name is
       * returned as a string.
       *
       * @return {(Object|String|null)} The address of the server
       * @public
       */
      address() {
        if (this.options.noServer) {
          throw new Error('The server is operating in "noServer" mode');
        }
        if (!this._server) return null;
        return this._server.address();
      }
      /**
       * Stop the server from accepting new connections and emit the `'close'` event
       * when all existing connections are closed.
       *
       * @param {Function} [cb] A one-time listener for the `'close'` event
       * @public
       */
      close(cb) {
        if (this._state === CLOSED) {
          if (cb) {
            this.once("close", () => {
              cb(new Error("The server is not running"));
            });
          }
          process.nextTick(emitClose, this);
          return;
        }
        if (cb) this.once("close", cb);
        if (this._state === CLOSING) return;
        this._state = CLOSING;
        if (this.options.noServer || this.options.server) {
          if (this._server) {
            this._removeListeners();
            this._removeListeners = this._server = null;
          }
          if (this.clients) {
            if (!this.clients.size) {
              process.nextTick(emitClose, this);
            } else {
              this._shouldEmitClose = true;
            }
          } else {
            process.nextTick(emitClose, this);
          }
        } else {
          const server = this._server;
          this._removeListeners();
          this._removeListeners = this._server = null;
          server.close(() => {
            emitClose(this);
          });
        }
      }
      /**
       * See if a given request should be handled by this server instance.
       *
       * @param {http.IncomingMessage} req Request object to inspect
       * @return {Boolean} `true` if the request is valid, else `false`
       * @public
       */
      shouldHandle(req) {
        if (this.options.path) {
          const index = req.url.indexOf("?");
          const pathname = index !== -1 ? req.url.slice(0, index) : req.url;
          if (pathname !== this.options.path) return false;
        }
        return true;
      }
      /**
       * Handle a HTTP Upgrade request.
       *
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @public
       */
      handleUpgrade(req, socket, head, cb) {
        socket.on("error", socketOnError);
        const key = req.headers["sec-websocket-key"];
        const upgrade = req.headers.upgrade;
        const version = +req.headers["sec-websocket-version"];
        if (req.method !== "GET") {
          const message = "Invalid HTTP method";
          abortHandshakeOrEmitwsClientError(this, req, socket, 405, message);
          return;
        }
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          const message = "Invalid Upgrade header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (key === void 0 || !keyRegex.test(key)) {
          const message = "Missing or invalid Sec-WebSocket-Key header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (version !== 13 && version !== 8) {
          const message = "Missing or invalid Sec-WebSocket-Version header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
            "Sec-WebSocket-Version": "13, 8"
          });
          return;
        }
        if (!this.shouldHandle(req)) {
          abortHandshake(socket, 400);
          return;
        }
        const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
        let protocols = /* @__PURE__ */ new Set();
        if (secWebSocketProtocol !== void 0) {
          try {
            protocols = subprotocol2.parse(secWebSocketProtocol);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Protocol header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
        const extensions = {};
        if (this.options.perMessageDeflate && secWebSocketExtensions !== void 0) {
          const perMessageDeflate = new PerMessageDeflate2({
            ...this.options.perMessageDeflate,
            isServer: true,
            maxPayload: this.options.maxPayload
          });
          try {
            const offers = extension2.parse(secWebSocketExtensions);
            if (offers[PerMessageDeflate2.extensionName]) {
              perMessageDeflate.accept(offers[PerMessageDeflate2.extensionName]);
              extensions[PerMessageDeflate2.extensionName] = perMessageDeflate;
            }
          } catch (err) {
            const message = "Invalid or unacceptable Sec-WebSocket-Extensions header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        if (this.options.verifyClient) {
          const info = {
            origin: req.headers[`${version === 8 ? "sec-websocket-origin" : "origin"}`],
            secure: !!(req.socket.authorized || req.socket.encrypted),
            req
          };
          if (this.options.verifyClient.length === 2) {
            this.options.verifyClient(info, (verified, code, message, headers) => {
              if (!verified) {
                return abortHandshake(socket, code || 401, message, headers);
              }
              this.completeUpgrade(
                extensions,
                key,
                protocols,
                req,
                socket,
                head,
                cb
              );
            });
            return;
          }
          if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
        }
        this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
      }
      /**
       * Upgrade the connection to WebSocket.
       *
       * @param {Object} extensions The accepted extensions
       * @param {String} key The value of the `Sec-WebSocket-Key` header
       * @param {Set} protocols The subprotocols
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @throws {Error} If called more than once with the same socket
       * @private
       */
      completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
        if (!socket.readable || !socket.writable) return socket.destroy();
        if (socket[kWebSocket]) {
          throw new Error(
            "server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration"
          );
        }
        if (this._state > RUNNING) return abortHandshake(socket, 503);
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        const headers = [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${digest}`
        ];
        const ws = new this.options.WebSocket(null, void 0, this.options);
        if (protocols.size) {
          const protocol = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
          if (protocol) {
            headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
            ws._protocol = protocol;
          }
        }
        if (extensions[PerMessageDeflate2.extensionName]) {
          const params = extensions[PerMessageDeflate2.extensionName].params;
          const value = extension2.format({
            [PerMessageDeflate2.extensionName]: [params]
          });
          headers.push(`Sec-WebSocket-Extensions: ${value}`);
          ws._extensions = extensions;
        }
        this.emit("headers", headers, req);
        socket.write(headers.concat("\r\n").join("\r\n"));
        socket.removeListener("error", socketOnError);
        ws.setSocket(socket, head, {
          allowSynchronousEvents: this.options.allowSynchronousEvents,
          maxBufferedChunks: this.options.maxBufferedChunks,
          maxFragments: this.options.maxFragments,
          maxPayload: this.options.maxPayload,
          skipUTF8Validation: this.options.skipUTF8Validation
        });
        if (this.clients) {
          this.clients.add(ws);
          ws.on("close", () => {
            this.clients.delete(ws);
            if (this._shouldEmitClose && !this.clients.size) {
              process.nextTick(emitClose, this);
            }
          });
        }
        cb(ws, req);
      }
    };
    module.exports = WebSocketServer2;
    function addListeners(server, map) {
      for (const event of Object.keys(map)) server.on(event, map[event]);
      return function removeListeners() {
        for (const event of Object.keys(map)) {
          server.removeListener(event, map[event]);
        }
      };
    }
    function emitClose(server) {
      server._state = CLOSED;
      server.emit("close");
    }
    function socketOnError() {
      this.destroy();
    }
    function abortHandshake(socket, code, message, headers) {
      message = message || http.STATUS_CODES[code];
      headers = {
        Connection: "close",
        "Content-Type": "text/html",
        "Content-Length": Buffer.byteLength(message),
        ...headers
      };
      socket.once("finish", socket.destroy);
      socket.end(
        `HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join("\r\n") + "\r\n\r\n" + message
      );
    }
    function abortHandshakeOrEmitwsClientError(server, req, socket, code, message, headers) {
      if (server.listenerCount("wsClientError")) {
        const err = new Error(message);
        Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
        server.emit("wsClientError", err, socket, req);
      } else {
        abortHandshake(socket, code, message, headers);
      }
    }
  }
});

// ../../node_modules/partysocket/dist/ws.js
if (!globalThis.EventTarget || !globalThis.Event)
  console.error(`
  PartySocket requires a global 'EventTarget' class to be available!
  You can polyfill this global by adding this to your code before any partysocket imports: 
  
  \`\`\`
  import 'partysocket/event-target-polyfill';
  \`\`\`
  Please file an issue at https://github.com/partykit/partykit if you're still having trouble.
`);
var isNode = typeof process !== "undefined" && typeof process.versions?.node !== "undefined";
var isReactNative = typeof navigator !== "undefined" && navigator.product === "ReactNative";
var DEFAULT = {
  maxReconnectionDelay: 1e4,
  minReconnectionDelay: 1e3 + Math.random() * 4e3,
  minUptime: 5e3,
  reconnectionDelayGrowFactor: 1.3,
  connectionTimeout: 4e3,
  maxRetries: Number.POSITIVE_INFINITY,
  maxEnqueuedMessages: Number.POSITIVE_INFINITY,
  startClosed: false,
  debug: false
};

// ../../node_modules/ws/wrapper.mjs
var import_stream = __toESM(require_stream(), 1);
var import_extension = __toESM(require_extension(), 1);
var import_permessage_deflate = __toESM(require_permessage_deflate(), 1);
var import_receiver = __toESM(require_receiver(), 1);
var import_sender = __toESM(require_sender(), 1);
var import_subprotocol = __toESM(require_subprotocol(), 1);
var import_websocket = __toESM(require_websocket(), 1);
var import_websocket_server = __toESM(require_websocket_server(), 1);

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
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join as join2 } from "node:path";
import { execFile } from "node:child_process";
import {
  accessSync,
  constants as fsConstants2,
  realpathSync,
  statSync as statSync2
} from "node:fs";
import { delimiter, join as join4 } from "node:path";
import {
  createHash as createHash2,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign
} from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync as readFileSync2,
  readdirSync,
  renameSync,
  unlinkSync,
  writeSync
} from "node:fs";
import { platform } from "node:os";
import { join as join3 } from "node:path";
import { join as join5 } from "node:path";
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
function describeGithubCredentialScope(scope) {
  if (!scope) return "unknown";
  return scope.mode === "all" ? "all repositories in the organization" : `[${scope.repos.join(", ")}]`;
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
  const client = createClient({
    // Strip a trailing slash AND a trailing `/v1` before appending `/v1`, so a
    // baseUrl of either `https://host` or `https://host/v1` (OpenClaw's docker
    // default carries `/v1`) yields a single `/v1`, never `/v1/v1`.
    baseUrl: `${normalizeManagementBaseUrl(opts.baseUrl)}/v1`,
    fetch: retryingFetch
  });
  client.use(auth);
  return client;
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
var REGISTER_TIMEOUT_MS = 2e3;
var MAX_ID_BYTES = 256;
function defaultBoxSocketPath() {
  const euid = typeof process.geteuid === "function" ? process.geteuid() : "nouid";
  return join2(tmpdir(), `spellguard-boxdaemon-${euid}`, "tasks.sock");
}
function withinIdBound(value) {
  return value.length > 0 && Buffer.byteLength(value, "utf8") <= MAX_ID_BYTES;
}
function ambientMultiplexerHandle(env = process.env) {
  const pane = env.TMUX_PANE?.trim();
  return pane && withinIdBound(pane) ? pane : void 0;
}
function registerBoxSession(registration, options = {}) {
  if (!withinIdBound(registration.sessionId) || !withinIdBound(registration.framework) || registration.workingDirectory.length === 0) {
    return Promise.resolve("skipped");
  }
  const socketPath = options.socketPath ?? defaultBoxSocketPath();
  const timeoutMs = options.timeoutMs ?? REGISTER_TIMEOUT_MS;
  const frame = JSON.stringify({
    requestId: `session-register-${randomUUID()}`,
    operation: "session.register",
    payload: {
      sessionId: registration.sessionId,
      framework: registration.framework,
      workingDirectory: registration.workingDirectory,
      ...registration.ambientLocation ? { ambientLocation: registration.ambientLocation } : {},
      ...registration.taskId ? { taskId: registration.taskId } : {}
    }
  });
  return new Promise((resolve7) => {
    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve7(outcome);
    };
    const socket = createConnection(socketPath);
    socket.setEncoding("utf8");
    const timer = setTimeout(() => finish("no_daemon"), timeoutMs);
    timer.unref?.();
    let response = "";
    socket.on("connect", () => {
      socket.end(frame);
    });
    socket.on("data", (chunk) => {
      response += chunk;
    });
    socket.on("end", () => {
      try {
        finish(
          JSON.parse(response).ok === true ? "registered" : "rejected"
        );
      } catch {
        finish("rejected");
      }
    });
    socket.on("error", () => finish("no_daemon"));
  });
}
async function captureSessionStart(stdin, framework, options = {}) {
  let payload;
  try {
    payload = stdin ? JSON.parse(stdin) : {};
  } catch {
    return "skipped";
  }
  if (payload === null || typeof payload !== "object") return "skipped";
  const sessionId = typeof payload.session_id === "string" ? payload.session_id : "";
  const workingDirectory = typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : process.cwd();
  if (!sessionId) return "skipped";
  const env = options.env ?? process.env;
  const taskId = env.SPELLGUARD_TASK_ID?.trim();
  return registerBoxSession(
    {
      sessionId,
      framework,
      workingDirectory,
      ambientLocation: ambientMultiplexerHandle(env),
      ...taskId ? { taskId } : {}
    },
    options
  );
}
var REPORT_KEY_PROOF_PREFIX = "spellguard report key v1\n";
var AGENT_REPORT_PLUGINS = [
  "claude_code",
  "codex",
  "grok_build",
  "oh_my_pi",
  "copilot"
];
function isAgentReportPlugin(value) {
  return typeof value === "string" && AGENT_REPORT_PLUGINS.includes(value);
}
function reportKeyProofBytes(publicKeyB64url) {
  return Buffer.from(`${REPORT_KEY_PROOF_PREFIX}${publicKeyB64url}`, "utf8");
}
var REPORT_KEY_FILE = "report-key.json";
var REPORT_KEY_PUBLIC_FILE = "report-key.pub";
var REPORT_KEY_STATE_FILE = "report-key.state";
var REPORT_KEY_FILES = [
  REPORT_KEY_FILE,
  REPORT_KEY_PUBLIC_FILE,
  REPORT_KEY_STATE_FILE
];
var KEY_FILE_FORMAT = 1;
function reportKeyFingerprint(publicKeyB64url) {
  return createHash2("sha256").update(Buffer.from(publicKeyB64url, "base64url")).digest("hex");
}
function rawPublicKey(privateKey) {
  const jwk = createPublicKey(privateKey).export({ format: "jwk" });
  if (typeof jwk.x !== "string") throw new Error("not an Ed25519 key");
  return jwk.x;
}
function readOwnerOnlyFile(path) {
  const noFollow = platform() === "win32" ? 0 : fsConstants.O_NOFOLLOW;
  const fd = openSync(path, fsConstants.O_RDONLY | noFollow);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
    if (platform() !== "win32" && (stat.mode & 63) !== 0) {
      throw new Error(`${path} is readable by others`);
    }
    return readFileSync2(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
function writeOwnerOnlyFileAtomic(dir, filename, content) {
  mkdirSync(dir, { recursive: true, mode: 448 });
  const tmp = writeTempFile(dir, content, 384);
  try {
    renameSync(tmp, join3(dir, filename));
  } catch (err) {
    removeQuietly(tmp);
    throw err;
  }
}
function writeTempFile(dir, content, mode) {
  const tmp = join3(dir, `.report-key.${randomBytes(8).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx", mode);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return tmp;
}
function removeQuietly(path) {
  try {
    unlinkSync(path);
  } catch {
  }
}
function parseKeyFile(text) {
  const file = JSON.parse(text);
  if (file.format !== KEY_FILE_FORMAT || file.algorithm !== "ed25519" || typeof file.agent_id !== "string" || !isAgentReportPlugin(file.plugin) || typeof file.private_key_pkcs8 !== "string" || typeof file.created_at !== "string") {
    throw new Error("report key file is not format 1");
  }
  const privateKey = createPrivateKey({
    key: Buffer.from(file.private_key_pkcs8, "base64url"),
    format: "der",
    type: "pkcs8"
  });
  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw new Error("report key is not Ed25519");
  }
  const publicKey = rawPublicKey(privateKey);
  return {
    agentId: file.agent_id,
    plugin: file.plugin,
    publicKey,
    // Derived from the key itself, never trusted from the file.
    fingerprint: reportKeyFingerprint(publicKey),
    createdAt: file.created_at,
    privateKey
  };
}
function readReportKey(configDir) {
  let text;
  try {
    text = readOwnerOnlyFile(join3(configDir, REPORT_KEY_FILE));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return parseKeyFile(text);
}
function writePublicFile(configDir, key) {
  const content = `${JSON.stringify(
    {
      format: KEY_FILE_FORMAT,
      algorithm: "ed25519",
      agent_id: key.agentId,
      plugin: key.plugin,
      public_key: key.publicKey,
      fingerprint: key.fingerprint,
      created_at: key.createdAt
    },
    null,
    2
  )}
`;
  const tmp = writeTempFile(configDir, content, 420);
  renameSync(tmp, join3(configDir, REPORT_KEY_PUBLIC_FILE));
}
function deleteReportKey(configDir) {
  for (const name of REPORT_KEY_FILES) removeQuietly(join3(configDir, name));
  try {
    for (const name of readdirSync(configDir)) {
      if (name.startsWith(".report-key.") && name.endsWith(".tmp")) {
        removeQuietly(join3(configDir, name));
      }
    }
  } catch {
  }
}
function loadOrCreateReportKey(input) {
  const agentId = input.agentId.toLowerCase();
  mkdirSync(input.configDir, { recursive: true, mode: 448 });
  for (let attempt = 0; attempt < 3; attempt++) {
    let existing = null;
    try {
      existing = readReportKey(input.configDir);
    } catch {
      deleteReportKey(input.configDir);
    }
    if (existing) {
      if (existing.agentId.toLowerCase() === agentId && existing.plugin === input.plugin) {
        return existing;
      }
      deleteReportKey(input.configDir);
    }
    const { privateKey } = generateKeyPairSync("ed25519");
    const publicKey = rawPublicKey(privateKey);
    const createdAt = (input.now?.() ?? /* @__PURE__ */ new Date()).toISOString();
    const file = {
      format: KEY_FILE_FORMAT,
      algorithm: "ed25519",
      agent_id: agentId,
      plugin: input.plugin,
      private_key_pkcs8: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
      public_key: publicKey,
      fingerprint: reportKeyFingerprint(publicKey),
      created_at: createdAt
    };
    const tmp = writeTempFile(
      input.configDir,
      `${JSON.stringify(file, null, 2)}
`,
      384
    );
    try {
      linkSync(tmp, join3(input.configDir, REPORT_KEY_FILE));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      continue;
    } finally {
      removeQuietly(tmp);
    }
    const key = {
      agentId,
      plugin: input.plugin,
      publicKey,
      fingerprint: file.fingerprint,
      createdAt,
      privateKey
    };
    writePublicFile(input.configDir, key);
    return key;
  }
  throw new Error("report key could not be made");
}
function reportKeyProof(key) {
  return sign(
    null,
    reportKeyProofBytes(key.publicKey),
    key.privateKey
  ).toString("base64url");
}
function readReportKeyState(configDir) {
  try {
    const parsed = JSON.parse(
      readOwnerOnlyFile(join3(configDir, REPORT_KEY_STATE_FILE))
    );
    if (typeof parsed.fingerprint !== "string" || parsed.state !== "active" && parsed.state !== "pending" && parsed.state !== "retired" || typeof parsed.baseUrl !== "string" || typeof parsed.at !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function writeReportKeyState(configDir, registration) {
  const tmp = writeTempFile(
    configDir,
    `${JSON.stringify(registration)}
`,
    384
  );
  renameSync(tmp, join3(configDir, REPORT_KEY_STATE_FILE));
}
var VERSION_IN_OUTPUT = /(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?)/;
var VERSION_TIMEOUT_MS = 3e3;
var CACHE_FILE = "framework-version.json";
function findOnPath(binary, pathValue = process.env.PATH) {
  for (const dir of (pathValue ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join4(dir, binary);
    try {
      accessSync(candidate, fsConstants2.X_OK);
      if (statSync2(candidate).isFile()) return candidate;
    } catch {
    }
  }
  return null;
}
function cacheKey(path, stat) {
  return `${path}\0${stat.size}\0${stat.mtimeMs}`;
}
function readCache(file) {
  try {
    const parsed = JSON.parse(readOwnerOnlyFile(file));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
function writeCache(cacheDir, cache) {
  try {
    writeOwnerOnlyFileAtomic(
      cacheDir,
      CACHE_FILE,
      `${JSON.stringify(cache)}
`
    );
  } catch {
  }
}
function spawnVersion(path) {
  return new Promise((resolve7) => {
    execFile(
      path,
      ["--version"],
      { timeout: VERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) return resolve7(null);
        const match = VERSION_IN_OUTPUT.exec(String(stdout));
        resolve7(match ? match[1] : null);
      }
    );
  });
}
async function frameworkVersion(input) {
  const found = findOnPath(input.binary, input.pathValue);
  if (!found) return null;
  let real;
  let stat;
  try {
    real = realpathSync(found);
    stat = statSync2(real);
  } catch {
    return null;
  }
  const file = join4(input.cacheDir, CACHE_FILE);
  const cache = readCache(file);
  const key = cacheKey(real, stat);
  const hit = cache[key];
  if (hit && hit.path === real) return hit.version;
  const version = await spawnVersion(found);
  if (version === null) return null;
  for (const [k, entry] of Object.entries(cache)) {
    if (entry.path === real) delete cache[k];
  }
  cache[key] = { path: real, size: stat.size, mtimeMs: stat.mtimeMs, version };
  writeCache(input.cacheDir, cache);
  return version;
}
var FILE = "agent-report-sessions.json";
var KEEP = 32;
var VALUE_MAX = 256;
function clean(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > VALUE_MAX) return null;
  return trimmed;
}
function hookStatedValues(input) {
  if (!input || typeof input !== "object") {
    return { model: null, permissionMode: null };
  }
  const record = input;
  let model = clean(record.model);
  if (model === null && record.model && typeof record.model === "object") {
    const m = record.model;
    model = clean(m.id) ?? clean(m.name);
  }
  return { model, permissionMode: clean(record.permission_mode) };
}
function readSessions(configDir) {
  try {
    const parsed = JSON.parse(
      readOwnerOnlyFile(join5(configDir, FILE))
    );
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
function recordHookStatedValues(configDir, sessionId, values, now = () => /* @__PURE__ */ new Date()) {
  if (!sessionId || values.model === null && values.permissionMode === null) {
    return;
  }
  try {
    const sessions = readSessions(configDir);
    const before = sessions[sessionId];
    sessions[sessionId] = {
      model: values.model ?? before?.model ?? null,
      permissionMode: values.permissionMode ?? before?.permissionMode ?? null,
      at: now().toISOString()
    };
    const kept = Object.entries(sessions).sort((a, b) => a[1].at < b[1].at ? 1 : -1).slice(0, KEEP);
    writeOwnerOnlyFileAtomic(
      configDir,
      FILE,
      `${JSON.stringify(Object.fromEntries(kept))}
`
    );
  } catch {
  }
}
async function postRegistration(input) {
  const client = createManagementClient({
    baseUrl: input.baseUrl,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetchImpl: input.fetchImpl
  });
  try {
    const { data, error, response } = await client.POST(
      "/agents/self/report-keys",
      {
        body: {
          plugin: input.key.plugin,
          public_key: input.key.publicKey,
          proof: reportKeyProof(input.key)
        }
      }
    );
    if (data)
      return { ok: true, state: data.state, fingerprint: data.fingerprint };
    const code = error?.error?.code;
    return { ok: false, status: response.status, code };
  } catch {
    return { ok: false };
  }
}
async function ensureReportKey(input) {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const key = loadOrCreateReportKey({
        configDir: input.configDir,
        agentId: input.agentId,
        plugin: input.plugin,
        now: input.now
      });
      const known = readReportKeyState(input.configDir);
      if (!input.force && known && known.fingerprint === key.fingerprint && known.baseUrl === input.baseUrl && known.state !== "retired") {
        return { ok: true, fingerprint: key.fingerprint, state: known.state };
      }
      const answer = await postRegistration({ ...input, key });
      if (answer.ok) {
        writeReportKeyState(input.configDir, {
          fingerprint: key.fingerprint,
          state: answer.state,
          baseUrl: input.baseUrl,
          at: (input.now?.() ?? /* @__PURE__ */ new Date()).toISOString()
        });
        return { ok: true, fingerprint: key.fingerprint, state: answer.state };
      }
      if (answer.status === 409 && answer.code === "report_key_retired") {
        deleteReportKey(input.configDir);
        continue;
      }
      return {
        ok: false,
        reason: answer.code ?? "registration_failed",
        status: answer.status
      };
    }
    return { ok: false, reason: "report_key_retired" };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "report_key_failed"
    };
  }
}
async function startAgentReportSession(input) {
  let sessionId = null;
  try {
    const parsed = JSON.parse(input.hookInput);
    if (parsed && typeof parsed === "object") {
      const id = parsed.session_id;
      if (typeof id === "string" && id.length > 0) sessionId = id;
      recordHookStatedValues(
        input.configDir,
        sessionId,
        hookStatedValues(parsed)
      );
    }
  } catch {
  }
  const work = (async () => {
    await frameworkVersion({
      binary: input.binary,
      cacheDir: input.configDir
    }).catch(() => null);
    if (!input.identity) return null;
    return ensureReportKey({
      configDir: input.configDir,
      agentId: input.identity.agentId,
      agentSecret: input.identity.agentSecret,
      baseUrl: input.identity.baseUrl,
      plugin: input.plugin,
      force: true,
      fetchImpl: input.fetchImpl
    });
  })();
  let timer;
  const timeout = new Promise((resolve7) => {
    timer = setTimeout(() => resolve7(null), input.timeoutMs ?? 8e3);
    timer.unref?.();
  });
  try {
    return await Promise.race([work.catch(() => null), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
function drainRenderedMessages() {
  const drained = __renderedForTest;
  __renderedForTest = [];
  return drained;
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
function isGrantHost(host) {
  return HOST_PATTERN.test(host);
}
function gitRoutingKey(host, pathPrefix) {
  return host === "github.com" ? pathPrefix : `${host}/${pathPrefix}`;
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
import { randomUUID as randomUUID2 } from "node:crypto";
import {
  chmodSync,
  closeSync as closeSync2,
  copyFileSync,
  existsSync as existsSync2,
  constants as fsConstants3,
  fstatSync as fstatSync2,
  fsyncSync as fsyncSync2,
  lstatSync,
  mkdirSync as mkdirSync2,
  openSync as openSync2,
  readFileSync as readFileSync3,
  readdirSync as readdirSync2,
  renameSync as renameSync2,
  rmSync,
  statSync as statSync3,
  symlinkSync,
  writeFileSync,
  writeSync as writeSync2
} from "node:fs";
import { homedir as homedir3, platform as platform2 } from "node:os";
import { dirname as dirname2, join as join7 } from "node:path";

// src/lib/hook-host.ts
import { existsSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { dirname, join as join6, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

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
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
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
function hostHasOwnAgent(framework, rootDir = spellguardRoot()) {
  const profile = hookHostProfile(framework);
  if (!profile || profile.framework === "claude_code") return false;
  return existsSync(join6(rootDir, profile.pathSlug, "config.json"));
}
function spellguardRoot() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg ? join6(xdg, "spellguard") : join6(homedir2(), ".config", "spellguard");
}
function hookHostProfile(framework) {
  const host = hookHostFrom(framework);
  return host ? HOOK_HOSTS[host] : null;
}

// src/lib/config-store.ts
function spellguardRootDir2() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg ? join7(xdg, "spellguard") : join7(homedir3(), ".config", "spellguard");
}
function legacyConfigDir() {
  return spellguardRootDir2();
}
function defaultConfigDir() {
  return join7(spellguardRootDir2(), currentHookHost().pathSlug);
}
function defaultConfigPath() {
  return join7(defaultConfigDir(), "config.json");
}
function readPrivateConfigFile(path) {
  const flags = fsConstants3.O_RDONLY | (platform2() === "win32" ? 0 : fsConstants3.O_NOFOLLOW);
  const fd = openSync2(path, flags);
  try {
    const stat = fstatSync2(fd);
    if (!stat.isFile()) throw new Error("protected config path is not a file");
    if (platform2() !== "win32" && (stat.mode & 63) !== 0) {
      throw new Error("protected config file permissions are too broad");
    }
    return readFileSync3(fd, "utf8");
  } finally {
    closeSync2(fd);
  }
}
function gitTokensPath(dir = defaultConfigDir()) {
  return join7(dir, "git-tokens");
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
    previous = JSON.parse(readFileSync3(path, "utf-8"));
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
  if (platform2() !== "win32") chmodSync(bak, 384);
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
  mkdirSync2(dirname2(path), { recursive: true, mode: 448 });
  const content = lines.length === 0 ? "" : `${lines.join("\n")}
`;
  const tmpPath = `${path}.tmp`;
  if (platform2() !== "win32") {
    const fd = openSync2(tmpPath, "w", 384);
    try {
      writeSync2(fd, content, 0, "utf-8");
    } finally {
      closeSync2(fd);
    }
  } else {
    writeFileSync(tmpPath, content, "utf-8");
  }
  renameSync2(tmpPath, path);
  const resetMarker = join7(
    dirname2(path),
    "github-grants",
    "current",
    ".reset-tombstone"
  );
  if (!config.revoked && config.scopedToken && existsSync2(resetMarker)) {
    rmSync(join7(dirname2(path), "github-grants"), {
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
    ownerUid = statSync3(path).uid;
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
    if ((statSync3(path).mode & 511) !== 384) return "unhealable";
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
  if (!existsSync2(path)) return { config: null, reason: "missing" };
  let permissionsHealed = false;
  if (platform2() !== "win32") {
    let mode;
    try {
      mode = statSync3(path).mode & 511;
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
    raw = readFileSync3(path, "utf-8");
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
  mkdirSync2(dirname2(path), { recursive: true, mode: 448 });
  const persisted = keepTokens(config, servedTokens(config));
  const content = JSON.stringify(persisted, null, 2);
  if (existsSync2(path)) {
    try {
      writeConfigSnapshot(path, persisted);
    } catch {
    }
  }
  const tmpPath = `${path}.tmp`;
  if (platform2() !== "win32") {
    const fd = openSync2(tmpPath, "w", 384);
    try {
      writeSync2(fd, content, 0, "utf-8");
    } finally {
      closeSync2(fd);
    }
  } else {
    writeFileSync(tmpPath, content, "utf-8");
  }
  writeGitTokensFile(persisted, dirname2(path));
  testHooks.beforeConfigCommit?.();
  renameSync2(tmpPath, path);
}
function markConfigRevoked(path = defaultConfigPath(), testHooks = {}) {
  const result = readConfig(path);
  if (result.config) {
    invalidateActiveGithubGrantGeneration(
      dirname2(path),
      testHooks,
      result.config.agentId
    );
    testHooks.afterV5Invalidation?.();
    writeConfig({ ...result.config, revoked: true }, path);
  }
}
function syncPath(path) {
  const fd = openSync2(path, "r");
  try {
    fsyncSync2(fd);
  } finally {
    closeSync2(fd);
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
  for (const entry of readdirSync2(generations, { withFileTypes: true })) {
    if (entry.name === activeName) continue;
    const candidate = join7(generations, entry.name);
    if (dirname2(candidate) !== generations) {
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
  const root = join7(configDir, "github-grants");
  const generations = join7(root, "generations");
  const deliveryId = randomUUID2();
  const generationName = `0-${deliveryId}`;
  const generation = join7(generations, generationName);
  mkdirSync2(root, { recursive: true, mode: 448 });
  requireRealDirectory(root);
  if (!existsSync2(generations)) mkdirSync2(generations, { mode: 448 });
  requireRealDirectory(generations);
  mkdirSync2(generation, { mode: 448 });
  mkdirSync2(join7(generation, "tokens"), { mode: 448 });
  let agentId = configuredAgentId;
  if (!agentId) {
    try {
      const active = JSON.parse(
        readPrivateConfigFile(join7(root, "current", "state.json"))
      );
      if (typeof active.agentId === "string") agentId = active.agentId;
      else if (typeof active.grants?.[0]?.agent_id === "string")
        agentId = active.grants[0].agent_id;
    } catch {
    }
  }
  writeFileSync(
    join7(generation, "state.json"),
    JSON.stringify({
      protocolVersion: 5,
      ...agentId ? { agentId } : {},
      deliveryId,
      grantSetRevision: "0",
      grants: []
    }),
    { mode: 384 }
  );
  writeFileSync(join7(generation, "manifest.tsv"), "\n", { mode: 384 });
  writeFileSync(join7(generation, ".reset-tombstone"), "", { mode: 384 });
  syncPath(join7(generation, "state.json"));
  syncPath(join7(generation, "manifest.tsv"));
  syncPath(join7(generation, ".reset-tombstone"));
  syncPath(join7(generation, "tokens"));
  syncPath(generation);
  syncPath(generations);
  testHooks.beforeV5Activation?.();
  const pendingCurrent = join7(root, `.current.${randomUUID2()}.tmp`);
  symlinkSync(join7("generations", generationName), pendingCurrent);
  renameSync2(pendingCurrent, join7(root, "current"));
  syncPath(root);
  testHooks.afterV5Activation?.();
  testHooks.beforeV5Cleanup?.();
  removeSiblingGenerations(generations, generationName);
}

// src/lib/daemon-spawn.ts
import { execFileSync as execFileSync3, spawn } from "node:child_process";
import {
  chmodSync as chmodSync2,
  existsSync as existsSync3,
  mkdirSync as mkdirSync3,
  readFileSync as readFileSync4,
  realpathSync as realpathSync2,
  renameSync as renameSync3,
  unlinkSync as unlinkSync2,
  writeFileSync as writeFileSync2
} from "node:fs";
import { dirname as dirname3, join as join8, resolve as resolve2, sep as sep2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function daemonScriptPath() {
  const here = dirname3(fileURLToPath2(import.meta.url));
  const devPath = join8(
    here,
    "..",
    "..",
    "bin",
    "spellguard-credential-daemon.ts"
  );
  const builtPath = join8(here, "spellguard-credential-daemon.mjs");
  const runningFromDist = here.endsWith(`${sep2}dist${sep2}bin`) || here.endsWith("/dist/bin");
  if (runningFromDist && existsSync3(builtPath)) return builtPath;
  if (existsSync3(devPath)) return devPath;
  return builtPath;
}
function readDaemonPid(pidPath) {
  if (!existsSync3(pidPath)) return null;
  try {
    const raw = readFileSync4(pidPath, "utf-8").trim();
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
  const pidDir = join8(configDir, "agents");
  const pidPath = join8(pidDir, `${config.agentId}.pid`);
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
  existsSync as existsSync4,
  mkdirSync as mkdirSync4,
  writeFileSync as writeFileSync3
} from "node:fs";
import { dirname as dirname4, join as join9, resolve as resolve3 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var HERE = dirname4(fileURLToPath3(import.meta.url));
function bundledHelperPath() {
  return resolve3(HERE, "..", "..", "bin", "spellguard-git-helper");
}
function ensureStableHelper(configDir) {
  const bundled = bundledHelperPath();
  try {
    const dest = join9(configDir, "bin", "spellguard-git-helper");
    mkdirSync4(dirname4(dest), { recursive: true });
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
  if (existsSync4(spec.envFilePath)) {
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

// src/lib/gh-config-dir.ts
import { join as join10 } from "node:path";
function ghConfigDirPath(configDir, agentId) {
  return join10(configDir, "gh", agentId);
}

// src/lib/github-grant-generation.ts
import {
  accessSync as accessSync2,
  closeSync as closeSync3,
  constants as fsConstants4,
  fstatSync as fstatSync3,
  lstatSync as lstatSync2,
  openSync as openSync3,
  readFileSync as readFileSync5,
  readSync,
  readlinkSync,
  rmSync as rmSync2,
  statSync as statSync4
} from "node:fs";
import { basename, dirname as dirname5, join as join11 } from "node:path";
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
  for (const dir of [configDir, dirname5(configDir)]) {
    const current = join11(dir, "github-grants", "current");
    try {
      lstatSync2(current);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      return [];
    }
    let manifest;
    try {
      manifest = readFileSync5(join11(current, "manifest.tsv"), "utf8");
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
  existsSync as existsSync5,
  mkdirSync as mkdirSync5,
  renameSync as renameSync4,
  rmSync as rmSync3,
  writeFileSync as writeFileSync4
} from "node:fs";
import { join as join13 } from "node:path";

// src/lib/stop-daemons.ts
import { readFileSync as readFileSync6, readdirSync as readdirSync3, unlinkSync as unlinkSync3 } from "node:fs";
import { join as join12 } from "node:path";
function stopLocalDaemons(opts) {
  const dir = join12(opts?.configDir ?? defaultConfigDir(), "agents");
  const kill = opts?.killImpl ?? process.kill.bind(process);
  let entries;
  try {
    entries = readdirSync3(dir).filter((f) => f.endsWith(".pid"));
  } catch {
    return [];
  }
  const stopped = [];
  for (const f of entries) {
    const p = join12(dir, f);
    let pid;
    try {
      pid = Number.parseInt(readFileSync6(p, "utf8").trim(), 10);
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
      unlinkSync3(p);
    } catch {
    }
  }
  return stopped;
}

// src/lib/migrate-legacy-config.ts
function moveFile(src, dst) {
  if (!existsSync5(src)) return false;
  try {
    renameSync4(src, dst);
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
  const marker = join13(legacyDir, ".migrated");
  if (existsSync5(marker))
    return { migrated: false, reason: "already-migrated" };
  const legacyConfig = join13(legacyDir, "config.json");
  if (!existsSync5(legacyConfig)) {
    return { migrated: false, reason: "no-legacy-config" };
  }
  const frameworkConfig = join13(frameworkDir, "config.json");
  if (existsSync5(frameworkConfig)) {
    return { migrated: false, reason: "framework-already-configured" };
  }
  const stop = opts.stopLegacyDaemons ?? ((dir) => stopLocalDaemons({ configDir: dir }));
  try {
    stop(legacyDir);
  } catch {
  }
  mkdirSync5(frameworkDir, { recursive: true, mode: 448 });
  if (!moveFile(legacyConfig, frameworkConfig)) {
    return { migrated: false, reason: "move-failed" };
  }
  moveFile(join13(legacyDir, "git-tokens"), join13(frameworkDir, "git-tokens"));
  const legacyAgents = join13(legacyDir, "agents");
  if (existsSync5(legacyAgents)) {
    try {
      renameSync4(legacyAgents, join13(frameworkDir, "agents"));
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
import { readFileSync as readFileSync8 } from "node:fs";
import { dirname as dirname6, resolve as resolve5 } from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";

// src/lib/mcp-inventory.ts
import { readFileSync as readFileSync7, statSync as statSync5 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join14, resolve as resolve4 } from "node:path";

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
    if (statSync5(path).size > MAX_CONFIG_BYTES) return void 0;
    return JSON.parse(readFileSync7(path, "utf8"));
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
  return dir ? join14(dir, ".claude.json") : join14(homedir4(), ".claude.json");
}
function collectMcpServers(options = {}) {
  try {
    const cwd = resolve4(options.cwd ?? process.cwd());
    const user = readJson(options.userConfigPath ?? defaultUserConfigPath());
    const projects = isRecord2(user) ? user.projects : void 0;
    const local = isRecord2(projects) ? projects[cwd] : void 0;
    const project = readJson(join14(cwd, ".mcp.json"));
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
    const here = dirname6(fileURLToPath4(import.meta.url));
    const manifest = JSON.parse(
      readFileSync8(resolve5(here, "..", "..", PLUGIN_MANIFEST), "utf8")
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
import { readFileSync as readFileSync9, readdirSync as readdirSync4, writeFileSync as writeFileSync5 } from "node:fs";
import { dirname as dirname7, join as join15 } from "node:path";
function bashQuote2(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}
function healOneCapture(file, name, email) {
  let content;
  try {
    content = readFileSync9(file, "utf-8");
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
    const dir = dirname7(envFilePath);
    for (const entry of readdirSync4(dir)) {
      if (/^sessionstart-hook-.*\.sh$/.test(entry)) {
        healOneCapture(join15(dir, entry), gitAuthorName, gitAuthorEmail);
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

// src/lib/agent-report-profile.ts
import { readFileSync as readFileSync10, statSync as statSync6 } from "node:fs";
import { join as join16, resolve as resolve6 } from "node:path";
var MAX_BYTES = 32 * 1024 * 1024;
var MANAGED_DIRS = {
  darwin: "/Library/Application Support/ClaudeCode",
  linux: "/etc/claude-code",
  win32: "C:\\ProgramData\\ClaudeCode"
};
function isRecord3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readJsonSource(path) {
  if (!path) return null;
  try {
    const stat = statSync6(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return "unreadable";
  } catch (error) {
    return error.code === "ENOENT" ? null : "unreadable";
  }
  try {
    return JSON.parse(readFileSync10(path, "utf8"));
  } catch {
    return "unreadable";
  }
}
function readTextSource(path) {
  if (!path) return null;
  try {
    const stat = statSync6(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return "unreadable";
  } catch (error) {
    return error.code === "ENOENT" ? null : "unreadable";
  }
  try {
    return readFileSync10(path, "utf8");
  } catch {
    return "unreadable";
  }
}
function userConfigDir(home, env) {
  return env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : join16(home, ".claude");
}
function userStatePath(home, env) {
  return env.CLAUDE_CONFIG_DIR ? join16(env.CLAUDE_CONFIG_DIR, ".claude.json") : join16(home, ".claude.json");
}
function userAndLocalMcp(state, repoRoot) {
  if (state === null) return { user: null, local: null };
  if (!isRecord3(state)) return { user: "unreadable", local: "unreadable" };
  const user = isRecord3(state.mcpServers) ? state.mcpServers : null;
  let local = null;
  if (repoRoot && isRecord3(state.projects)) {
    const entry = state.projects[resolve6(repoRoot)];
    if (isRecord3(entry) && isRecord3(entry.mcpServers)) local = entry.mcpServers;
  }
  return { user, local };
}
var SETTINGS_ORDER = [
  "managed_settings",
  "local_settings",
  "project_settings",
  "user_settings"
];
function firstStringIn(sources, order, read) {
  for (const name of order) {
    const settings = sources[name];
    if (!isRecord3(settings)) continue;
    const value = read(settings);
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}
function firstString(sources, read) {
  return firstStringIn(sources, SETTINGS_ORDER, read);
}
function readSharedPluginVersion() {
  const version = readPluginVersion();
  return version === "unknown" ? null : version;
}
var AGENT_REPORT_PROFILE = {
  plugin: "claude_code",
  framework: "claude_code",
  binary: "claude",
  readSources({ repoRoot, home, env }) {
    const managedDir = MANAGED_DIRS[process.platform] ?? null;
    const state = readJsonSource(userStatePath(home, env));
    const mcp = userAndLocalMcp(state, repoRoot);
    return {
      managed_settings: readJsonSource(
        managedDir ? join16(managedDir, "managed-settings.json") : null
      ),
      managed_mcp: readJsonSource(
        managedDir ? join16(managedDir, "managed-mcp.json") : null
      ),
      user_settings: readJsonSource(
        join16(userConfigDir(home, env), "settings.json")
      ),
      project_settings: readJsonSource(
        repoRoot ? join16(repoRoot, ".claude", "settings.json") : null
      ),
      local_settings: readJsonSource(
        repoRoot ? join16(repoRoot, ".claude", "settings.local.json") : null
      ),
      project_mcp: readJsonSource(
        repoRoot ? join16(repoRoot, ".mcp.json") : null
      ),
      user_mcp: mcp.user,
      local_mcp: mcp.local
    };
  },
  settingsModel(sources) {
    return firstString(sources, (settings) => settings.model);
  },
  settingsPermissions(sources) {
    const mode = firstString(
      sources,
      (settings) => isRecord3(settings.permissions) ? settings.permissions.defaultMode : null
    );
    return mode === null ? null : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = env.ANTHROPIC_MODEL?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion
};
var GROK_SETTINGS_ORDER = [
  "local_settings",
  "project_settings",
  "user_settings"
];
var GROK_BUILD_REPORT_PROFILE = {
  plugin: "grok_build",
  framework: "grok_build",
  binary: "grok",
  readSources({ repoRoot, home, env }) {
    const userDir = env.GROK_CONFIG_DIR ? env.GROK_CONFIG_DIR : join16(home, ".grok");
    return {
      user_settings: readJsonSource(join16(userDir, "settings.json")),
      user_mcp: readJsonSource(join16(userDir, "mcp.json")),
      project_settings: readJsonSource(
        repoRoot ? join16(repoRoot, ".grok", "settings.json") : null
      ),
      local_settings: readJsonSource(
        repoRoot ? join16(repoRoot, ".grok", "settings.local.json") : null
      ),
      project_mcp: readJsonSource(
        repoRoot ? join16(repoRoot, ".mcp.json") : null
      ),
      grok_mcp: readJsonSource(
        repoRoot ? join16(repoRoot, ".grok", "mcp.json") : null
      )
    };
  },
  settingsModel(sources) {
    return firstStringIn(
      sources,
      GROK_SETTINGS_ORDER,
      (settings) => settings.model
    );
  },
  settingsPermissions(sources) {
    const mode = firstStringIn(
      sources,
      GROK_SETTINGS_ORDER,
      (settings) => isRecord3(settings.permissions) ? settings.permissions.defaultMode ?? settings.permissions.mode : settings.permissionMode
    );
    return mode === null ? null : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = env.GROK_MODEL?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion
};
var OMP_SETTINGS_ORDER = [
  "project_settings",
  "project_config",
  "user_settings",
  "user_config"
];
var OH_MY_PI_REPORT_PROFILE = {
  plugin: "oh_my_pi",
  framework: "oh_my_pi",
  binary: "omp",
  readSources({ repoRoot, home, env }) {
    const userDir = env.PI_CODING_AGENT_DIR ? env.PI_CODING_AGENT_DIR : join16(home, ".omp", "agent");
    return {
      user_config: readJsonSource(join16(userDir, "config.json")),
      user_settings: readJsonSource(join16(userDir, "settings.json")),
      user_mcp: readJsonSource(join16(userDir, "mcp.json")),
      project_config: readJsonSource(
        repoRoot ? join16(repoRoot, ".omp", "config.json") : null
      ),
      project_settings: readJsonSource(
        repoRoot ? join16(repoRoot, ".omp", "settings.json") : null
      ),
      project_mcp: readJsonSource(
        repoRoot ? join16(repoRoot, ".omp", "mcp.json") : null
      )
    };
  },
  settingsModel(sources) {
    return firstStringIn(
      sources,
      OMP_SETTINGS_ORDER,
      (settings) => settings.model ?? settings.defaultModel
    );
  },
  settingsPermissions(sources) {
    const mode = firstStringIn(
      sources,
      OMP_SETTINGS_ORDER,
      (settings) => isRecord3(settings.permissions) ? settings.permissions.mode ?? settings.permissions.defaultMode : settings.permissionMode
    );
    return mode === null ? null : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = (env.PI_MODEL ?? env.OMP_MODEL)?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion
};
var COPILOT_SETTINGS_ORDER = ["user_config"];
var COPILOT_REPORT_PROFILE = {
  plugin: "copilot",
  framework: "copilot",
  binary: "copilot",
  readSources({ repoRoot, home, env }) {
    const userDir = env.COPILOT_CONFIG_DIR ? env.COPILOT_CONFIG_DIR : join16(home, ".copilot");
    return {
      user_config: readJsonSource(join16(userDir, "config.json")),
      user_mcp: readJsonSource(join16(userDir, "mcp-config.json")),
      project_mcp: readJsonSource(
        repoRoot ? join16(repoRoot, ".vscode", "mcp.json") : null
      ),
      repo_instructions: readTextSource(
        repoRoot ? join16(repoRoot, ".github", "copilot-instructions.md") : null
      ),
      repo_setup_steps: readTextSource(
        repoRoot ? join16(repoRoot, ".github", "copilot-setup-steps.yml") : null
      )
    };
  },
  settingsModel(sources) {
    return firstStringIn(
      sources,
      COPILOT_SETTINGS_ORDER,
      (settings) => settings.model
    );
  },
  settingsPermissions(sources) {
    const mode = firstStringIn(
      sources,
      COPILOT_SETTINGS_ORDER,
      (settings) => isRecord3(settings.permissions) ? settings.permissions.mode ?? settings.permissions.defaultMode : settings.permissionMode
    );
    return mode === null ? null : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = env.COPILOT_MODEL?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion
};
var HOST_REPORT_PROFILES = {
  claude_code: AGENT_REPORT_PROFILE,
  grok_build: GROK_BUILD_REPORT_PROFILE,
  oh_my_pi: OH_MY_PI_REPORT_PROFILE,
  copilot: COPILOT_REPORT_PROFILE
};
function agentReportProfileForHost(host) {
  return HOST_REPORT_PROFILES[host];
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

// src/lib/host-detection.ts
var ENVIRONMENT_HOSTS = [
  [/^GROK_/, "grok_build"],
  [/^CURSOR_VERSION$/, "grok_build"],
  [/^DEVIN_/, "devin"]
];
var CREDENTIAL_NAME = /(_API_KEY|_KEY|_TOKEN|_SECRET)$/;
function hostFromEnvironment(env) {
  const names = Object.keys(env).filter(
    (name) => env[name] !== void 0 && !CREDENTIAL_NAME.test(name)
  );
  for (const [pattern, host] of ENVIRONMENT_HOSTS) {
    if (names.some((name) => pattern.test(name))) return host;
  }
  return void 0;
}
function sessionStartForeignHost(env = process.env) {
  if (env.CLAUDE_ENV_FILE) return null;
  return hostFromEnvironment(env) ?? null;
}

// src/lib/session-start-hook-output.ts
function sessionStartAdditionalContext(messages) {
  const actionable = messages.filter(
    (m) => m.level === "error" || m.level === "warn"
  );
  if (actionable.length === 0) return null;
  const lines = actionable.map(
    (m) => m.detail ? `${m.message} \u2014 ${m.detail}` : m.message
  );
  return [
    "Spellguard session-start notice \u2014 relay the following to the user at the start of your reply (these are Spellguard credential states that need user action):",
    ...lines.map((l) => `\u2022 ${l}`)
  ].join("\n");
}

// bin/run-session-start.ts
async function agentReportSessionStart(stdin) {
  try {
    const profile = agentReportProfileForHost(currentHookHost().framework);
    const { config } = readConfig();
    await startAgentReportSession({
      hookInput: stdin,
      configDir: defaultConfigDir(),
      plugin: profile.plugin,
      binary: profile.binary,
      identity: config?.agentId && config.agentSecret && config.spellguardBaseUrl ? {
        agentId: config.agentId,
        agentSecret: config.agentSecret,
        baseUrl: config.spellguardBaseUrl
      } : null
    });
  } catch {
  }
}
async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  if (currentHookHost().framework === "claude_code") {
    const foreign = sessionStartForeignHost();
    if (foreign && hostHasOwnAgent(foreign)) process.exit(0);
  }
  const sessionCapture = captureSessionStart(
    stdin,
    currentHookHost().framework
  );
  try {
    await runSessionStart();
    await sessionCapture;
    await agentReportSessionStart(stdin);
    const additionalContext = sessionStartAdditionalContext(
      drainRenderedMessages()
    );
    if (additionalContext) {
      process.stdout.write(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext
          }
        })}
`
      );
    }
    process.exit(0);
  } catch (err) {
    process.stderr.write(
      `hook-session-start failed: ${err?.message ?? err}
`
    );
    process.exit(0);
  }
}
main();
