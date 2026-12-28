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
    var platform5 = process.env.npm_config_platform || os.platform();
    var libc = process.env.LIBC || (isAlpine(platform5) ? "musl" : "glibc");
    var armv = process.env.ARM_VERSION || (arch === "arm64" ? "8" : vars.arm_version) || "";
    var uv = (process.versions.uv || "").split(".")[0];
    module.exports = load2;
    function load2(dir) {
      return runtimeRequire(load2.resolve(dir));
    }
    load2.resolve = load2.path = function(dir) {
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
      var prebuild = resolve6(dir);
      if (prebuild) return prebuild;
      var nearby = resolve6(path.dirname(process.execPath));
      if (nearby) return nearby;
      var target = [
        "platform=" + platform5,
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
      function resolve6(dir2) {
        var tuples = readdirSync5(path.join(dir2, "prebuilds")).map(parseTuple);
        var tuple = tuples.filter(matchTuple(platform5, arch)).sort(compareTuples)[0];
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
      var platform6 = arr[0];
      var architectures = arr[1].split("+");
      if (!platform6) return;
      if (!architectures.length) return;
      if (!architectures.every(Boolean)) return;
      return { name, platform: platform6, architectures };
    }
    function matchTuple(platform6, arch2) {
      return function(tuple) {
        if (tuple == null) return false;
        if (tuple.platform !== platform6) return false;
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
    function isAlpine(platform6) {
      return platform6 === "linux" && fs.existsSync("/etc/alpine-release");
    }
    load2.parseTags = parseTags;
    load2.matchTags = matchTags;
    load2.compareTags = compareTags;
    load2.parseTuple = parseTuple;
    load2.matchTuple = matchTuple;
    load2.compareTuples = compareTuples;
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
        let merge2 = false;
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
          merge2 = options.mask && options.readOnly && !skipMasking;
        }
        let payloadLength = dataLength;
        if (dataLength >= 65536) {
          offset += 8;
          payloadLength = 127;
        } else if (dataLength > 125) {
          offset += 2;
          payloadLength = 126;
        }
        const target = Buffer.allocUnsafe(merge2 ? dataLength + offset : offset);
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
        if (merge2) {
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
      constructor(type2) {
        this[kTarget] = null;
        this[kType] = type2;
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
      constructor(type2, options = {}) {
        super(type2);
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
      constructor(type2, options = {}) {
        super(type2);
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
      constructor(type2, options = {}) {
        super(type2);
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
      addEventListener(type2, handler, options = {}) {
        for (const listener of this.listeners(type2)) {
          if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            return;
          }
        }
        let wrapper;
        if (type2 === "message") {
          wrapper = function onMessage(data, isBinary2) {
            const event = new MessageEvent2("message", {
              data: isBinary2 ? data : data.toString()
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type2 === "close") {
          wrapper = function onClose(code, message) {
            const event = new CloseEvent("close", {
              code,
              reason: message.toString(),
              wasClean: this._closeFrameReceived && this._closeFrameSent
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type2 === "error") {
          wrapper = function onError(error) {
            const event = new ErrorEvent("error", {
              error,
              message: error.message
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type2 === "open") {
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
          this.once(type2, wrapper);
        } else {
          this.on(type2, wrapper);
        }
      },
      /**
       * Remove an event listener.
       *
       * @param {String} type A string representing the event type to remove
       * @param {(Function|Object)} handler The listener to remove
       * @public
       */
      removeEventListener(type2, handler) {
        for (const listener of this.listeners(type2)) {
          if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            this.removeListener(type2, listener);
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
    function parse2(header) {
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
    module.exports = { format, parse: parse2 };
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
    var { randomBytes: randomBytes2, createHash: createHash4 } = __require("crypto");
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
    var { format, parse: parse2 } = require_extension();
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
      set binaryType(type2) {
        if (!BINARY_TYPES.includes(type2)) return;
        this._binaryType = type2;
        if (this._receiver) this._receiver._binaryType = type2;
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
        const digest = createHash4("sha1").update(key + GUID).digest("base64");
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
            extensions = parse2(secWebSocketExtensions);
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
    function receiverOnMessage(data, isBinary2) {
      this[kWebSocket].emit("message", data, isBinary2);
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
      ws.on("message", function message(msg, isBinary2) {
        const data = !isBinary2 && duplex._readableState.objectMode ? msg.toString() : msg;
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
    function parse2(header) {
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
    module.exports = { parse: parse2 };
  }
});

// ../../node_modules/ws/lib/websocket-server.js
var require_websocket_server = __commonJS({
  "../../node_modules/ws/lib/websocket-server.js"(exports, module) {
    "use strict";
    var EventEmitter = __require("events");
    var http = __require("http");
    var { Duplex } = __require("stream");
    var { createHash: createHash4 } = __require("crypto");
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
        const digest = createHash4("sha1").update(key + GUID).digest("base64");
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
    function addListeners(server, map2) {
      for (const event of Object.keys(map2)) server.on(event, map2[event]);
      return function removeListeners() {
        for (const event of Object.keys(map2)) {
          server.removeListener(event, map2[event]);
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
import { createHash } from "node:crypto";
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
import { homedir as homedir2 } from "node:os";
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
function normalizeManagementBaseUrl(baseUrl) {
  let url = baseUrl;
  while (url.endsWith("/")) url = url.slice(0, -1);
  if (url.endsWith("/v1")) url = url.slice(0, -3);
  return url;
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
      await new Promise((resolve6) => setTimeout(resolve6, retryDelay));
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
var CONFIGURATION_DIGEST_FORMAT = 1;
var UNREADABLE_SOURCE = "unreadable";
var REDACTED = "<redacted>";
var SECRET_KEY = /token|secret|password|passwd|credential|api[_-]?key|apikey|auth|cookie|private/i;
var SECRET_VALUE = /^(?:bearer\s+\S+|basic\s+\S+|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})$/i;
function isAsciiLetter(code) {
  return code >= 65 && code <= 90 || code >= 97 && code <= 122;
}
function isSchemeChar(code) {
  return isAsciiLetter(code) || code >= 48 && code <= 57 || code === 43 || // '+'
  code === 45 || // '-'
  code === 46;
}
function isUrlTerminator(ch) {
  return ch === '"' || ch === "'" || ch === "<" || ch === ">" || /\s/.test(ch);
}
var PATH_CHAR = /[A-Za-z0-9._-]/;
function trimSlash(path) {
  let out = path;
  while (out.length > 1 && out.endsWith("/")) out = out.slice(0, -1);
  return out;
}
function replacePath(value, prefix, marker) {
  if (prefix.length === 0 || prefix === "/") return value;
  let out = "";
  let from = 0;
  for (; ; ) {
    const at = value.indexOf(prefix, from);
    if (at < 0) break;
    const before = at === 0 ? "" : value[at - 1];
    const after = value[at + prefix.length] ?? "";
    const startsPath = at === 0 || !PATH_CHAR.test(before);
    const endsPath = after === "" || after === "/" || !PATH_CHAR.test(after);
    const afterFileScheme = at >= 7 && value.slice(at - 7, at).toLowerCase() === "file://";
    if (startsPath && endsPath && (before !== "/" || afterFileScheme)) {
      out += value.slice(from, at) + marker;
    } else {
      out += value.slice(from, at + prefix.length);
    }
    from = at + prefix.length;
  }
  return out + value.slice(from);
}
function replacePaths(value, paths) {
  let out = value;
  if (paths.repo) out = replacePath(out, trimSlash(paths.repo), "<repo>");
  if (paths.home) out = replacePath(out, trimSlash(paths.home), "~");
  return out;
}
function stripOneUrl(url) {
  const scheme = url.indexOf("://");
  if (scheme < 0) return url;
  let rest = url.slice(scheme + 3);
  const cut = rest.search(/[?#]/);
  if (cut >= 0) rest = rest.slice(0, cut);
  const slash = rest.indexOf("/");
  const authority = slash >= 0 ? rest.slice(0, slash) : rest;
  const at = authority.lastIndexOf("@");
  if (at >= 0) rest = rest.slice(at + 1);
  return `${url.slice(0, scheme + 3)}${rest}`;
}
function findSchemeStart(value, sep3, min) {
  let start = sep3;
  while (start > min && isSchemeChar(value.charCodeAt(start - 1))) {
    start--;
  }
  while (start < sep3 && !isAsciiLetter(value.charCodeAt(start))) {
    start++;
  }
  return start;
}
function stripUrl(value) {
  let sep3 = value.indexOf("://");
  if (sep3 < 0) return value;
  let out = "";
  let cursor = 0;
  while (sep3 >= 0) {
    const start = findSchemeStart(value, sep3, cursor);
    const bodyStart = sep3 + 3;
    const valid = start < sep3 && bodyStart < value.length && !isUrlTerminator(value[bodyStart]);
    if (!valid) {
      sep3 = value.indexOf("://", bodyStart);
      continue;
    }
    let end = bodyStart + 1;
    while (end < value.length && !isUrlTerminator(value[end])) {
      end++;
    }
    out += value.slice(cursor, start) + stripOneUrl(value.slice(start, end));
    cursor = end;
    sep3 = value.indexOf("://", end);
  }
  return out + value.slice(cursor);
}
function canonicalString(value, paths) {
  if (SECRET_VALUE.test(value.trim())) return REDACTED;
  return replacePaths(stripUrl(value), paths);
}
function canonicalValue(value, paths) {
  if (value === null || value === void 0) return null;
  if (typeof value === "string") return canonicalString(value, paths);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return value;
  }
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (Array.isArray(value)) return value.map((v) => canonicalValue(v, paths));
  if (typeof value === "object") {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      const name = replacePaths(key, paths);
      out[name] = SECRET_KEY.test(key) ? REDACTED : canonicalValue(child, paths);
    }
    return out;
  }
  return null;
}
function jcs(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error("JCS has no non-finite numbers");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(jcs).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const members = keys.map(
      (key) => `${JSON.stringify(key)}:${jcs(value[key])}`
    );
    return `{${members.join(",")}}`;
  }
  throw new Error(`JCS cannot serialize a ${typeof value}`);
}
function canonicalSource(source, paths, options = {}) {
  if (source === null || source === void 0) return null;
  if (source === UNREADABLE_SOURCE) return UNREADABLE_SOURCE;
  let value = source;
  if (options.dropTopLevelKeys?.length && typeof value === "object" && !Array.isArray(value)) {
    const copy = { ...value };
    for (const key of options.dropTopLevelKeys) delete copy[key];
    value = copy;
  }
  return jcs(canonicalValue(value, paths));
}
function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
function configurationDigest(input) {
  const sources = {};
  const canonical = {};
  for (const name of Object.keys(input.sources).sort()) {
    const text = canonicalSource(
      input.sources[name],
      input.paths,
      input.options?.[name]
    );
    canonical[name] = text;
    sources[name] = text === null ? null : text === UNREADABLE_SOURCE ? UNREADABLE_SOURCE : sha256Hex(text);
  }
  const digest = sha256Hex(
    jcs({
      format: CONFIGURATION_DIGEST_FORMAT,
      framework: input.framework,
      sources
    })
  );
  return { format: CONFIGURATION_DIGEST_FORMAT, digest, sources, canonical };
}
var AGENT_REPORT_KIND = "agent-commit-report";
var AGENT_REPORT_FORMAT = 1;
var AGENT_REPORT_SIGNING_PREFIX = "spellguard agent commit report v1\n";
var REPORT_KEY_PROOF_PREFIX = "spellguard report key v1\n";
var AGENT_REPORT_MODEL_PATTERN = /^[A-Za-z0-9._:/@[\]-]{1,128}$/;
var AGENT_REPORT_PERMISSION_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
var AGENT_REPORT_VERSION_PATTERN = /^[A-Za-z0-9._+-]{1,64}$/;
var AGENT_REPORT_SOURCE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
var UNRECOGNIZED = "unrecognized";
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
function bounded(value, pattern) {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return pattern.test(trimmed) ? trimmed : UNRECOGNIZED;
}
function agentReportText(input) {
  const model = input.model === null ? null : {
    value: bounded(input.model.value, AGENT_REPORT_MODEL_PATTERN),
    source: input.model.source
  };
  const permissions = input.permissions === null ? null : {
    mode: bounded(
      input.permissions.mode,
      AGENT_REPORT_PERMISSION_PATTERN
    ),
    approval_policy: bounded(
      input.permissions.approval_policy,
      AGENT_REPORT_PERMISSION_PATTERN
    ),
    sandbox_mode: bounded(
      input.permissions.sandbox_mode,
      AGENT_REPORT_PERMISSION_PATTERN
    ),
    source: input.permissions.source
  };
  const normalizedPermissions = permissions && permissions.mode === null && permissions.approval_policy === null && permissions.sandbox_mode === null ? null : permissions;
  const sources = {};
  for (const name of Object.keys(input.configuration.sources).sort()) {
    if (!AGENT_REPORT_SOURCE_PATTERN.test(name)) continue;
    sources[name] = input.configuration.sources[name];
  }
  const text = {
    kind: AGENT_REPORT_KIND,
    format: AGENT_REPORT_FORMAT,
    agent: input.agentId.toLowerCase(),
    plugin: input.plugin,
    key: input.keyFingerprint,
    repository: {
      host: input.repositoryHost ?? "github.com",
      name: input.repoFullName.toLowerCase()
    },
    commit: input.commitSha.toLowerCase(),
    arrival: input.arrival,
    attribution: input.attribution === null ? null : {
      agent_attributed_lines: input.attribution.agentAttributedLines,
      total_changed_lines: input.attribution.totalChangedLines,
      files: input.attribution.files
    },
    framework_version: bounded(
      input.frameworkVersion,
      AGENT_REPORT_VERSION_PATTERN
    ),
    plugin_version: bounded(input.pluginVersion, AGENT_REPORT_VERSION_PATTERN),
    model: model?.value === null ? null : model,
    permissions: normalizedPermissions,
    configuration: {
      format: input.configuration.format,
      digest: input.configuration.digest,
      sources
    }
  };
  return JSON.stringify(text);
}
function agentReportSigningBytes(text) {
  return Buffer.from(`${AGENT_REPORT_SIGNING_PREFIX}${text}`, "utf8");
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
function signAgentReport(key, text) {
  return sign(null, agentReportSigningBytes(text), key.privateKey).toString(
    "base64url"
  );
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
function findOnPath(binary2, pathValue = process.env.PATH) {
  for (const dir of (pathValue ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join4(dir, binary2);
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
  return new Promise((resolve6) => {
    execFile(
      path,
      ["--version"],
      { timeout: VERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) return resolve6(null);
        const match = VERSION_IN_OUTPUT.exec(String(stdout));
        resolve6(match ? match[1] : null);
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
function readHookStatedValues(configDir, sessionId) {
  if (!sessionId) return { model: null, permissionMode: null };
  const entry = readSessions(configDir)[sessionId];
  return {
    model: clean(entry?.model),
    permissionMode: clean(entry?.permissionMode)
  };
}
var LAST_CONFIGURATION_FILE = "last-configuration.json";
function keepLastConfiguration(configDir, canonical) {
  try {
    writeOwnerOnlyFileAtomic(
      configDir,
      LAST_CONFIGURATION_FILE,
      `${JSON.stringify(canonical, null, 2)}
`
    );
  } catch {
  }
}
function modelOf(stated, profile, env, sources) {
  if (stated.model) return { value: stated.model, source: "hook" };
  const fromEnv = profile.environmentModel(env);
  if (fromEnv) return { value: fromEnv, source: "environment" };
  const fromSettings = profile.settingsModel(sources);
  if (fromSettings) return { value: fromSettings, source: "settings" };
  return null;
}
function permissionsOf(stated, profile, sources) {
  const settings = profile.settingsPermissions(sources);
  if (stated.permissionMode) {
    return {
      mode: stated.permissionMode,
      approval_policy: settings?.approval_policy ?? null,
      sandbox_mode: settings?.sandbox_mode ?? null,
      source: "hook"
    };
  }
  if (settings && (settings.mode !== null || settings.approval_policy !== null || settings.sandbox_mode !== null)) {
    return { ...settings, source: "settings" };
  }
  return null;
}
function signingKey(configDir, agentId) {
  let key;
  try {
    key = readReportKey(configDir);
  } catch {
    return null;
  }
  if (!key || key.agentId.toLowerCase() !== agentId.toLowerCase()) return null;
  const state = readReportKeyState(configDir);
  if (state && state.fingerprint === key.fingerprint && state.state === "retired") {
    return null;
  }
  return key;
}
async function buildAgentReport(input) {
  const env = input.env ?? process.env;
  const home = input.home ?? homedir2();
  const { profile } = input;
  if (input.hookStated) {
    recordHookStatedValues(input.configDir, input.sessionId, input.hookStated);
  }
  const session = readHookStatedValues(input.configDir, input.sessionId);
  const stated = {
    model: input.hookStated?.model ?? session.model,
    permissionMode: input.hookStated?.permissionMode ?? session.permissionMode
  };
  const sources = profile.readSources({ repoRoot: input.repoRoot, home, env });
  const configuration = configurationDigest({
    framework: profile.framework,
    sources,
    paths: { home, repo: input.repoRoot },
    options: profile.canonicalOptions
  });
  keepLastConfiguration(input.configDir, configuration.canonical);
  const key = signingKey(input.configDir, input.agentId);
  const text = agentReportText({
    agentId: input.agentId,
    plugin: profile.plugin,
    keyFingerprint: key?.fingerprint ?? null,
    repositoryHost: input.commit.repositoryHost,
    repoFullName: input.commit.repoFullName,
    commitSha: input.commit.commitSha,
    arrival: input.commit.arrival,
    attribution: input.commit.attribution,
    frameworkVersion: await frameworkVersion({
      binary: profile.binary,
      cacheDir: input.configDir,
      pathValue: env.PATH
    }),
    pluginVersion: profile.pluginVersion(),
    model: modelOf(stated, profile, env, sources),
    permissions: permissionsOf(stated, profile, sources),
    configuration: {
      format: configuration.format,
      digest: configuration.digest,
      sources: configuration.sources
    }
  });
  return key ? { text, signature: signAgentReport(key, text) } : { text };
}
async function postRegistration(input) {
  const client2 = createManagementClient({
    baseUrl: input.baseUrl,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetchImpl: input.fetchImpl
  });
  try {
    const { data, error, response } = await client2.POST(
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

// src/hooks/post-tool-use-observation.ts
import { execFileSync as execFileSync5, execSync } from "node:child_process";
import { homedir as homedir5 } from "node:os";
import { join as join12 } from "node:path";

// ../coding-agent-core/src/hooks/post-tool-use-edit.ts
import { execFileSync } from "node:child_process";
import { readFileSync as readFileSync3, statSync as statSync3 } from "node:fs";
import { relative } from "node:path";

// ../coding-agent-core/src/lib/edit-baseline.ts
function baselineContent(rowsNewestFirst, options) {
  const fragments = [];
  for (const row of rowsNewestFirst) {
    if (options.exclude?.(row)) continue;
    if (row.fragment || !row.origin) {
      fragments.push(row.contentAfter);
      continue;
    }
    return [row.contentAfter, ...fragments].join("\n");
  }
  const head = options.headContent();
  return [...head === null ? [] : [head], ...fragments].join("\n");
}

// ../coding-agent-core/src/lib/edit-contest.ts
import { posix } from "node:path";
var STRUCTURED_RECORD_LATENCY_MS = 3e3;
var OTHER_AGENT_ACTIVE_MS = 10 * 60 * 1e3;
function fileKey(path) {
  return posix.normalize(path).replace(/^\.\//, "");
}
function landingInterval(row) {
  const recorded = Date.parse(row.timestamp);
  const start = row.windowStart ? Date.parse(row.windowStart) : recorded - STRUCTURED_RECORD_LATENCY_MS;
  const end = row.windowEnd ? Date.parse(row.windowEnd) : recorded;
  return Number.isNaN(start) || Number.isNaN(end) ? null : { start, end };
}
function overlaps(a, b) {
  if (!a || !b) return true;
  return a.start <= b.end && b.start <= a.end;
}
function isInferred(row) {
  return row.origin === "inferred";
}
function claimInterval(row) {
  const landing = landingInterval(row);
  if (!landing || !row.claimStart) return landing;
  const start = Date.parse(row.claimStart);
  return Number.isNaN(start) ? null : { start, end: landing.end };
}
function inBaseline(other, row) {
  if (!wasVisibleTo(other, row)) return false;
  const otherLanding = landingInterval(other);
  const realStart = landingInterval(row)?.start;
  return otherLanding !== null && realStart !== void 0 && otherLanding.end < realStart;
}
function wasVisibleTo(other, row) {
  const seen = row.baselineSeenId;
  return seen != null && other.id != null && other.id <= seen;
}
function isContested(row, sameFile) {
  if (!isInferred(row)) return false;
  const claim = claimInterval(row);
  return sameFile.some(
    (other) => other.agentId !== row.agentId && overlaps(claim, landingInterval(other)) && !inBaseline(other, row)
  );
}
function groupByFile(spans) {
  const byFile = /* @__PURE__ */ new Map();
  for (const span of spans) {
    const key = fileKey(span.filePath);
    const list = byFile.get(key);
    if (list) list.push(span);
    else byFile.set(key, [span]);
  }
  return byFile;
}
function uncontestedEdits(rows, spans) {
  const byFile = groupByFile(spans);
  return rows.filter(
    (row) => !isContested(row, byFile.get(fileKey(row.filePath)) ?? [])
  );
}
function contestSettleDelayMs(own, spans, agentId, nowMs) {
  let newestInferredEnd = Number.NEGATIVE_INFINITY;
  for (const row of own) {
    if (!isInferred(row)) continue;
    const end = landingInterval(row)?.end ?? Number.NEGATIVE_INFINITY;
    newestInferredEnd = Math.max(newestInferredEnd, end);
  }
  const settlesAt = newestInferredEnd + STRUCTURED_RECORD_LATENCY_MS;
  if (!(settlesAt > nowMs)) return 0;
  const otherActive = spans.some(
    (span) => span.agentId !== agentId && nowMs - Date.parse(span.timestamp) < OTHER_AGENT_ACTIVE_MS
  );
  return otherActive ? Math.min(settlesAt - nowMs, STRUCTURED_RECORD_LATENCY_MS) : 0;
}

// ../coding-agent-core/src/hooks/post-tool-use-edit.ts
function asToolResult(toolResponse) {
  return toolResponse !== null && typeof toolResponse === "object" ? toolResponse : {};
}
function defaultReadHeadContent(workingDir, relPath) {
  try {
    return execFileSync("git", ["show", `HEAD:${relPath}`], {
      cwd: workingDir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return null;
  }
}
function defaultReadFileText(absPath) {
  try {
    return readFileSync3(absPath, "utf8");
  } catch {
    return null;
  }
}
function defaultReadMtimeMs(absPath) {
  try {
    return statSync3(absPath).mtimeMs;
  } catch {
    return null;
  }
}
function writeLanding(absPath, deps) {
  const mtime = deps.readMtimeMs(absPath);
  return mtime === null ? { start: deps.nowMs - STRUCTURED_RECORD_LATENCY_MS, end: deps.nowMs } : { start: mtime, end: mtime };
}
async function writeBaseline(args) {
  const { result } = args;
  if (typeof result.originalFile === "string") return result.originalFile;
  if (result.type === "create") return "";
  const history = await args.store.queryFileHistory({
    workingDir: args.workingDir,
    filePath: args.relPath
  });
  return baselineContent(history, {
    exclude: (row) => row.agentId !== args.agentId && isInferred(row) && overlaps(claimInterval(row), args.landing),
    headContent: () => args.readHeadContent(args.workingDir, args.relPath)
  });
}
function wholeFileEdit(result, input) {
  const original = result.originalFile;
  const oldString = input.old_string ?? "";
  if (typeof original !== "string" || oldString === "") return null;
  if (result.userModified === true) return null;
  if (!original.includes(oldString)) return null;
  const newString = input.new_string ?? "";
  const target = newString === "" && !oldString.endsWith("\n") && original.includes(`${oldString}
`) ? `${oldString}
` : oldString;
  const after = input.replace_all ? original.split(target).join(newString) : original.replace(target, () => newString);
  return { before: original, after };
}
function withDefaults(deps) {
  return {
    readHeadContent: deps?.readHeadContent ?? defaultReadHeadContent,
    readMtimeMs: deps?.readMtimeMs ?? defaultReadMtimeMs,
    readFileText: deps?.readFileText ?? defaultReadFileText,
    nowMs: deps?.nowMs ?? Date.now()
  };
}
function movedPast(onDisk, written) {
  if (onDisk === null) return false;
  return comparable(onDisk) !== comparable(written);
}
function comparable(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}
async function recordEditFromToolUse(input) {
  if (input.toolName !== "Edit" && input.toolName !== "Write") return;
  const absPath = input.toolInput.file_path;
  if (!absPath) return;
  const result = asToolResult(input.toolResponse);
  if (result.staged === true) return;
  const deps = withDefaults(input.deps);
  const { workingDir, agentId } = input.sessionContext;
  const relPath = relative(workingDir, absPath);
  const landing = writeLanding(absPath, deps);
  const onDisk = deps.readFileText(absPath);
  const whole = input.toolName === "Edit" ? wholeFileEdit(result, input.toolInput) : null;
  let contentBefore;
  let contentAfter;
  if (input.toolName === "Write") {
    contentBefore = await writeBaseline({
      store: input.store,
      workingDir,
      relPath,
      agentId,
      result,
      landing,
      readHeadContent: deps.readHeadContent
    });
    contentAfter = input.toolInput.content ?? "";
  } else {
    contentBefore = whole?.before ?? input.toolInput.old_string ?? "";
    contentAfter = whole?.after ?? input.toolInput.new_string ?? "";
  }
  if (contentBefore === contentAfter) return;
  await input.store.record({
    workingDir,
    filePath: relPath,
    contentBefore,
    contentAfter,
    sessionId: input.sessionContext.sessionId,
    agentId,
    timestamp: new Date(deps.nowMs).toISOString(),
    origin: "reported",
    // An Edit kept as its strings, or an Edit or Write the disk has moved past.
    fragment: whole === null && input.toolName === "Edit" ? true : movedPast(onDisk, contentAfter),
    windowStart: new Date(landing.start).toISOString(),
    windowEnd: new Date(landing.end).toISOString()
  });
}

// ../coding-agent-core/src/lib/bash-command-timing.ts
import {
  chmodSync,
  mkdirSync as mkdirSync2,
  readFileSync as readFileSync4,
  readdirSync as readdirSync2,
  rmSync,
  statSync as statSync4,
  writeFileSync
} from "node:fs";
import { join as join2 } from "node:path";
var TIMING_SUBDIR = "bash-timing";
var STALE_MS = 60 * 60 * 1e3;
function safeKey(key) {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 200) || "nokey";
}
function timingDir(rootDir) {
  return join2(rootDir, TIMING_SUBDIR);
}
function consumeBashCommandStart(input) {
  const dir = timingDir(input.rootDir);
  const file = join2(dir, `${safeKey(input.key)}.txt`);
  let result = null;
  try {
    const raw = readFileSync4(file, "utf8").trim();
    const n = Number(raw);
    if (Number.isFinite(n)) result = n;
  } catch {
    result = null;
  }
  try {
    rmSync(file, { force: true });
  } catch {
  }
  pruneStale(dir, input.nowMs);
  return result;
}
function pruneStale(dir, nowMs) {
  try {
    for (const entry of readdirSync2(dir)) {
      const p = join2(dir, entry);
      try {
        if (nowMs - statSync4(p).mtimeMs > STALE_MS) rmSync(p, { force: true });
      } catch {
      }
    }
  } catch {
  }
}

// ../coding-agent-core/src/lib/bash-edit-capture.ts
import { execFileSync as execFileSync2 } from "node:child_process";
import { lstatSync, readFileSync as readFileSync5, realpathSync as realpathSync2, statSync as statSync5 } from "node:fs";
import { join as join7, posix as posix2, sep } from "node:path";

// ../coding-agent-core/src/lib/edit-store.ts
import { chmodSync as chmodSync2, existsSync, mkdirSync as mkdirSync3 } from "node:fs";
import { join as join6 } from "node:path";

// ../coding-agent-core/src/lib/sqlite-backend.ts
import { createRequire } from "node:module";
var localRequire = typeof __require === "function" ? __require : createRequire(import.meta.url);
function suppressSqliteExperimentalWarning() {
  const original = process.emitWarning;
  process.emitWarning = ((warning, ...rest) => {
    const optsOrType = rest[0];
    const type2 = typeof optsOrType === "object" && optsOrType !== null ? optsOrType.type : optsOrType;
    const name = typeof warning === "object" ? warning?.name : void 0;
    const message = typeof warning === "string" ? warning : warning?.message ?? "";
    const isSqliteExperimental = type2 === "ExperimentalWarning" || name === "ExperimentalWarning" || typeof message === "string" && message.includes("SQLite is an experimental");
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
    const backend2 = adaptNodeSqlite(mod.DatabaseSync);
    const probe = backend2.open(":memory:");
    probe.exec("CREATE TABLE __probe (x); DROP TABLE __probe;");
    probe.close();
    return backend2;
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

// ../coding-agent-core/src/lib/edit-store.ts
var backend = loadSqliteBackend();
var warnedDegraded = false;
function noopStore() {
  if (!warnedDegraded) {
    warnedDegraded = true;
    process.stderr.write(
      "[spellguard-plugin] edit-store unavailable (no SQLite backend: node:sqlite not flag-free on this Node and better-sqlite3 not installed). Edit history will not be recorded; commit-observation correlation is degraded. Run /spellguard-setup or upgrade to Node 24+ to enable it.\n"
    );
  }
  return {
    async record(_r) {
    },
    async queryByDir(_input) {
      return [];
    },
    async queryByDirAllAgents(_input) {
      return [];
    },
    async querySpansAllAgents(_input) {
      return [];
    },
    async queryFileHistory(_input) {
      return [];
    },
    async pruneOlderThan(_input) {
    },
    close() {
    }
  };
}
var ADDED_COLUMNS = [
  ["origin", "TEXT"],
  ["fragment", "INTEGER"],
  ["window_start", "TEXT"],
  ["window_end", "TEXT"],
  ["claim_start", "TEXT"],
  ["baseline_seen_id", "INTEGER"]
];
function ensureAddedColumns(db) {
  const present = new Set(
    db.prepare("SELECT name FROM pragma_table_info('edits')").all().map((column) => column.name)
  );
  for (const [name, type2] of ADDED_COLUMNS) {
    if (present.has(name)) continue;
    try {
      db.exec(`ALTER TABLE edits ADD COLUMN ${name} ${type2}`);
    } catch (err) {
      if (!/duplicate column/i.test(String(err?.message))) throw err;
    }
  }
}
var SELECT_COLUMNS = `
  id, working_dir AS workingDir, file_path AS filePath,
  content_before AS contentBefore, content_after AS contentAfter,
  session_id AS sessionId, agent_id AS agentId, timestamp, origin,
  fragment, window_start AS windowStart, window_end AS windowEnd,
  claim_start AS claimStart, baseline_seen_id AS baselineSeenId`;
function fromRow(row) {
  return { ...row, fragment: row.fragment === 1 || row.fragment === true };
}
function openEditStore(opts) {
  if (!backend) return noopStore();
  mkdirSync3(opts.rootDir, { recursive: true });
  tryChmod(opts.rootDir, 448);
  const dbPath = join6(opts.rootDir, "edits.db");
  const db = backend.open(dbPath);
  db.pragma("busy_timeout = 5000");
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      working_dir TEXT NOT NULL,
      file_path TEXT NOT NULL,
      content_before TEXT NOT NULL,
      content_after TEXT NOT NULL,
      session_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      origin TEXT,
      fragment INTEGER,
      window_start TEXT,
      window_end TEXT,
      claim_start TEXT,
      baseline_seen_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS edits_dir_ts ON edits (working_dir, timestamp);
  `);
  ensureAddedColumns(db);
  const insert = db.prepare(`
    INSERT INTO edits (working_dir, file_path, content_before, content_after,
                       session_id, agent_id, timestamp, origin, fragment,
                       window_start, window_end, claim_start, baseline_seen_id)
    VALUES (@workingDir, @filePath, @contentBefore, @contentAfter, @sessionId,
            @agentId, @timestamp, @origin, @fragment, @windowStart, @windowEnd,
            @claimStart, @baselineSeenId)
  `);
  const queryStmt = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM edits
    WHERE working_dir = @workingDir AND agent_id = @agentId
      AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp ASC
  `);
  const queryAllAgentsStmt = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM edits
    WHERE working_dir = @workingDir AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp ASC
  `);
  const queryFileStmt = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM edits
    WHERE working_dir = @workingDir AND file_path = @filePath
      AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp DESC, id DESC
  `);
  const querySpansStmt = db.prepare(`
    SELECT id, file_path AS filePath, agent_id AS agentId, timestamp, origin,
           window_start AS windowStart, window_end AS windowEnd,
           claim_start AS claimStart, baseline_seen_id AS baselineSeenId
    FROM edits
    WHERE working_dir = @workingDir AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp ASC
  `);
  const pruneStmt = db.prepare("DELETE FROM edits WHERE timestamp < @cutoff");
  pruneStmt.run({
    cutoff: new Date(Date.now() - 24 * 60 * 60 * 1e3).toISOString()
  });
  for (const suffix of ["", "-wal", "-shm"]) {
    const path = `${dbPath}${suffix}`;
    if (existsSync(path)) tryChmod(path, 384);
  }
  return {
    async record(r) {
      insert.run({
        ...r,
        origin: r.origin ?? null,
        fragment: r.fragment ? 1 : 0,
        windowStart: r.windowStart ?? null,
        windowEnd: r.windowEnd ?? null,
        claimStart: r.claimStart ?? null,
        baselineSeenId: r.baselineSeenId ?? null
      });
    },
    async queryByDir(input) {
      return queryStmt.all({
        workingDir: input.workingDir,
        agentId: input.agentId,
        since: input.sinceIso ?? null
      }).map(fromRow);
    },
    async queryByDirAllAgents(input) {
      return queryAllAgentsStmt.all({
        workingDir: input.workingDir,
        since: input.sinceIso ?? null
      }).map(fromRow);
    },
    async querySpansAllAgents(input) {
      return querySpansStmt.all({
        workingDir: input.workingDir,
        since: input.sinceIso ?? null
      });
    },
    async queryFileHistory(input) {
      return queryFileStmt.all({
        workingDir: input.workingDir,
        filePath: input.filePath,
        since: input.sinceIso ?? null
      }).map(fromRow);
    },
    async pruneOlderThan(input) {
      pruneStmt.run({ cutoff: input.olderThanIso });
    },
    close() {
      db.close();
    }
  };
}
function tryChmod(path, mode) {
  try {
    chmodSync2(path, mode);
  } catch {
  }
}

// ../coding-agent-core/src/lib/bash-edit-capture.ts
var WINDOW_SLACK_MS = 3e3;
var COMMITTED_WINDOW_SLACK_MS = 1500;
var DEFAULT_WINDOW_MS = 15e3;
var MAX_FILE_BYTES = 2 * 1024 * 1024;
var MAX_CANDIDATES = 500;
var BINARY_SNIFF_BYTES = 8e3;
var SECRET_FILE_RES = [
  /^\.env(\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.keystore$/i,
  /\.jks$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i
];
function defaultGitExec(gitRoot) {
  return (args) => {
    try {
      return execFileSync2("git", args, {
        cwd: gitRoot,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"]
      });
    } catch {
      return null;
    }
  };
}
function defaultReadFileBytes(absPath) {
  try {
    return readFileSync5(absPath);
  } catch {
    return null;
  }
}
function defaultStatMtimeMs(absPath) {
  try {
    return statSync5(absPath).mtimeMs;
  } catch {
    return null;
  }
}
function defaultIsSymlink(absPath) {
  try {
    return lstatSync(absPath).isSymbolicLink();
  } catch {
    return false;
  }
}
function defaultRealPath(p) {
  try {
    return realpathSync2(p);
  } catch {
    return null;
  }
}
function isWithin(child, parent) {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}
function isBinary(buf) {
  const n = Math.min(buf.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < n; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}
function normalizeKey(p) {
  return posix2.normalize(p).replace(/^\.\//, "");
}
function isSecretPath(path) {
  const base = path.split("/").pop() ?? path;
  return SECRET_FILE_RES.some((re) => re.test(base));
}
function parsePorcelainZ(out) {
  const parts = out.split("\0");
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry || entry.length < 3) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code[0] === "R" || code[0] === "C" || code[1] === "R" || code[1] === "C") {
      i++;
    }
    if (code === "D " || code === " D") continue;
    if (code[0] === "U" || code[1] === "U" || code === "AA" || code === "DD")
      continue;
    if (path) paths.push(path);
  }
  return paths;
}
function collectCandidatePaths(gitExec, includeCommittedSet) {
  const dirty = /* @__PURE__ */ new Set();
  const status = gitExec([
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--no-renames"
  ]);
  if (status) for (const p of parsePorcelainZ(status)) dirty.add(p);
  const committed = /* @__PURE__ */ new Set();
  if (includeCommittedSet) {
    const out = gitExec([
      "diff-tree",
      "--no-commit-id",
      "--name-only",
      "-r",
      "-z",
      "--root",
      "HEAD"
    ]);
    if (out) {
      for (const p of out.split("\0")) if (p && !dirty.has(p)) committed.add(p);
    }
  }
  return { dirty: [...dirty], committed: [...committed] };
}
function realCommandStart(input, fallback) {
  const started = input.commandStartedAtMs;
  return started !== void 0 && Number.isFinite(started) ? started : fallback;
}
function computeWindowStart(input) {
  if (input.commandStartedAtMs != null && Number.isFinite(input.commandStartedAtMs)) {
    return input.commandStartedAtMs - input.slack;
  }
  if (input.durationMs != null && input.durationMs >= 0) {
    return input.nowMs - input.durationMs - input.slack;
  }
  return input.nowMs - DEFAULT_WINDOW_MS;
}
function selectFreshPaths(paths, gitRoot, realGitRoot, deps, windowStartMs) {
  const fresh = [];
  for (const path of paths) {
    if (isSecretPath(path)) continue;
    const abs = join7(gitRoot, path);
    if (deps.isSymlink(abs)) continue;
    const real = deps.realPath(abs);
    if (real === null) continue;
    if (realGitRoot !== null && !isWithin(real, realGitRoot)) continue;
    const mtime = deps.statMtimeMs(abs);
    if (mtime === null) continue;
    if (mtime < windowStartMs) continue;
    fresh.push(path);
  }
  return fresh;
}
function readReconcilableText(readFileBytes, abs) {
  const buf = readFileBytes(abs);
  if (!buf) return null;
  if (buf.length > MAX_FILE_BYTES) return null;
  if (isBinary(buf)) return null;
  return buf.toString("utf8");
}
async function buildLedgerMap(store, gitRoot, nowMs) {
  const sinceIso = new Date(nowMs - 24 * 60 * 60 * 1e3).toISOString();
  let ledger = [];
  try {
    ledger = await store.queryByDirAllAgents({ workingDir: gitRoot, sinceIso });
  } catch {
    ledger = [];
  }
  const byPath = /* @__PURE__ */ new Map();
  for (const e of ledger) {
    const key = normalizeKey(e.filePath);
    byPath.set(key, [e, ...byPath.get(key) ?? []]);
  }
  let seenId = 0;
  for (const e of ledger) seenId = Math.max(seenId, e.id ?? 0);
  return { byPath, seenId };
}
function editedByAnotherAgentDuring(rows, agentId, command) {
  return rows.some(
    (row) => row.agentId !== agentId && overlaps(landingInterval(row), command)
  );
}
async function recordFreshEdits(args) {
  const { store, freshPaths, input, gitExec, readFileBytes, nowMs } = args;
  const now = new Date(nowMs).toISOString();
  const command = { start: args.commandStartMs, end: nowMs };
  const { byPath: rowsByPath, seenId } = await buildLedgerMap(
    store,
    input.gitRoot,
    nowMs
  );
  const baseRef = input.isCommit && !input.skipCommittedSet ? "HEAD^" : "HEAD";
  let recorded = 0;
  for (const path of freshPaths) {
    const contentAfter = readReconcilableText(
      readFileBytes,
      join7(input.gitRoot, path)
    );
    if (contentAfter === null) continue;
    const key = normalizeKey(path);
    const rows = rowsByPath.get(key) ?? [];
    const witness = editedByAnotherAgentDuring(rows, input.agentId, command);
    const contentBefore = witness ? contentAfter : baselineContent(rows, {
      headContent: () => gitExec(["show", `${baseRef}:${path}`])
    });
    if (!witness && contentAfter === contentBefore) continue;
    const row = {
      workingDir: input.gitRoot,
      filePath: path,
      contentBefore,
      contentAfter,
      sessionId: input.sessionId,
      agentId: input.agentId,
      timestamp: now,
      origin: "inferred",
      fragment: false,
      // When this command's own change could have landed: its real window.
      windowStart: new Date(args.commandStartMs).toISOString(),
      windowEnd: now,
      // What a claim may hold: the selection window, slack included. A
      // witness claims nothing.
      claimStart: witness ? null : new Date(args.windowStartMs).toISOString(),
      baselineSeenId: seenId
    };
    await store.record(row);
    rowsByPath.set(key, [row, ...rows]);
    recorded++;
  }
  return recorded;
}
async function captureBashEdits(input) {
  const deps = input.deps ?? {};
  const gitExec = deps.gitExec ?? defaultGitExec(input.gitRoot);
  const readFileBytes = deps.readFileBytes ?? defaultReadFileBytes;
  const selectDeps = {
    statMtimeMs: deps.statMtimeMs ?? defaultStatMtimeMs,
    isSymlink: deps.isSymlink ?? defaultIsSymlink,
    realPath: deps.realPath ?? defaultRealPath
  };
  const nowMs = deps.nowMs ?? Date.now();
  const openStore = deps.openStore ?? (() => openEditStore({ rootDir: input.editsRootDir }));
  try {
    const hasRealTiming = input.commandStartedAtMs != null && Number.isFinite(input.commandStartedAtMs) || input.durationMs != null && input.durationMs >= 0;
    const includeCommittedSet = input.isCommit && !input.skipCommittedSet && hasRealTiming;
    const { dirty, committed } = collectCandidatePaths(
      gitExec,
      includeCommittedSet
    );
    if (dirty.length === 0 && committed.length === 0)
      return { recorded: 0, truncated: false };
    const realGitRoot = selectDeps.realPath(input.gitRoot);
    const dirtyWindowStart = computeWindowStart({
      commandStartedAtMs: input.commandStartedAtMs,
      durationMs: input.durationMs,
      nowMs,
      slack: WINDOW_SLACK_MS
    });
    const committedWindowStart = computeWindowStart({
      commandStartedAtMs: input.commandStartedAtMs,
      durationMs: input.durationMs,
      nowMs,
      slack: COMMITTED_WINDOW_SLACK_MS
    });
    const freshSet = /* @__PURE__ */ new Set([
      ...selectFreshPaths(
        dirty,
        input.gitRoot,
        realGitRoot,
        selectDeps,
        dirtyWindowStart
      ),
      ...selectFreshPaths(
        committed,
        input.gitRoot,
        realGitRoot,
        selectDeps,
        committedWindowStart
      )
    ]);
    let freshPaths = [...freshSet];
    if (freshPaths.length === 0) return { recorded: 0, truncated: false };
    let truncated = false;
    if (freshPaths.length > MAX_CANDIDATES) {
      truncated = true;
      process.stderr.write(
        `[bash-edit-capture] ${freshPaths.length} changed files exceed the ${MAX_CANDIDATES} per-command cap; attributing the first ${MAX_CANDIDATES} only.
`
      );
      freshPaths = freshPaths.slice(0, MAX_CANDIDATES);
    }
    const store = openStore();
    try {
      const recorded = await recordFreshEdits({
        store,
        freshPaths,
        input,
        gitExec,
        readFileBytes,
        nowMs,
        // The loose window: a file selected through either set was written no
        // earlier than this, so a claim's window covers it.
        windowStartMs: dirtyWindowStart,
        commandStartMs: realCommandStart(input, dirtyWindowStart)
      });
      return { recorded, truncated };
    } finally {
      store.close();
    }
  } catch (err) {
    process.stderr.write(
      `[bash-edit-capture] reconcile failed: ${err?.message ?? err}
`
    );
    return { recorded: 0, truncated: false };
  }
}

// ../coding-agent-core/src/lib/commit-arrival.ts
import { closeSync as closeSync2, openSync as openSync2, readSync, statSync as statSync6 } from "node:fs";
var REFLOG_HEAD = /^([0-9a-f]{40}) ([0-9a-f]{40}) (.*) <([^>]*)> (\d+) ([+-]\d{4})$/;
function parseReflogLine(line) {
  const tab = line.indexOf("	");
  const head = tab < 0 ? line : line.slice(0, tab);
  const match = REFLOG_HEAD.exec(head.trimEnd());
  if (!match) return null;
  return {
    newSha: match[2],
    identName: match[3],
    identEmail: match[4],
    message: tab < 0 ? "" : line.slice(tab + 1).trimEnd()
  };
}
var REBASE_STEP = /\(([a-z-]+)\)$/;
var REBASE_ARRIVAL_STEPS = /* @__PURE__ */ new Set(["start", "finish", "abort"]);
function mergeOutcome(text) {
  if (text.startsWith("Fast-forward")) return "pulled";
  if (text.startsWith("Merge made by")) return "made";
  return "unknown";
}
function rebaseStep(action) {
  const step = REBASE_STEP.exec(action)?.[1];
  if (step === void 0) return "unknown";
  return REBASE_ARRIVAL_STEPS.has(step) ? "pulled" : "replayed";
}
function classifyReflogAction(message) {
  const colon = message.indexOf(": ");
  const action = colon < 0 ? message : message.slice(0, colon);
  const text = colon < 0 ? "" : message.slice(colon + 2);
  switch (action) {
    case "commit":
    case "commit (initial)":
    case "commit (merge)":
      return "made";
    case "commit (amend)":
      return "amend";
    case "commit (cherry-pick)":
    case "cherry-pick":
    case "revert":
    case "am":
      return "replayed";
    default:
      break;
  }
  const command = action.split(" ")[0];
  switch (command) {
    case "merge":
      return mergeOutcome(text);
    case "pull":
      return REBASE_STEP.test(action) ? rebaseStep(action) : mergeOutcome(text);
    case "rebase":
      return rebaseStep(action);
    case "checkout":
    case "reset":
    case "clone":
      return "pulled";
    default:
      return "unknown";
  }
}
function sameEmail(a, b) {
  return a != null && b != null && a.trim().toLowerCase() === b.trim().toLowerCase();
}
function commitArrival(entry, commit) {
  if (entry === null) return "unknown";
  const kind = classifyReflogAction(entry.message);
  if (kind === "pulled" || kind === "unknown") return kind;
  const committedHere = commit.committerName === entry.identName && sameEmail(commit.committerEmail, entry.identEmail);
  if (!committedHere) return "unknown";
  if (kind === "amend") {
    return sameEmail(commit.authorEmail, commit.committerEmail) ? "made" : "replayed";
  }
  return kind;
}
var REFLOG_TAIL_BYTES = 1024 * 1024;
function findReflogEntry(reflogPath, sha) {
  let fd;
  try {
    const size = statSync6(reflogPath).size;
    const start = Math.max(0, size - REFLOG_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    fd = openSync2(reflogPath, "r");
    let read = 0;
    while (read < buf.length) {
      const n = readSync(fd, buf, read, buf.length - read, start + read);
      if (n === 0) break;
      read += n;
    }
    const lines = buf.toString("utf8", 0, read).split("\n");
    for (const line of lines) {
      const entry = parseReflogLine(line);
      if (entry?.newSha === sha) return entry;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== void 0) {
      try {
        closeSync2(fd);
      } catch {
      }
    }
  }
}

// ../coding-agent-core/src/lib/commit-observation-emitter.ts
import { posix as posix3 } from "node:path";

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
function isPathPrefix(prefix) {
  return prefix !== "" && prefix.split("/").every(isPathSegment);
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

// ../coding-agent-core/src/lib/github-grant-reader.ts
import {
  closeSync as closeSync3,
  constants as fsConstants3,
  fstatSync as fstatSync2,
  lstatSync as lstatSync2,
  openSync as openSync3,
  readFileSync as readFileSync6,
  readlinkSync
} from "node:fs";
import { platform as platform2 } from "node:os";
import { dirname, join as join8 } from "node:path";
var UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
var CURRENT_TARGET_PATTERN = /^generations\/(\d+)-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function readPrivateConfigFile(path) {
  const flags = fsConstants3.O_RDONLY | (platform2() === "win32" ? 0 : fsConstants3.O_NOFOLLOW);
  const fd = openSync3(path, flags);
  try {
    const stat = fstatSync2(fd);
    if (!stat.isFile()) throw new Error("protected config path is not a file");
    if (platform2() !== "win32" && (stat.mode & 63) !== 0) {
      throw new Error("protected config file permissions are too broad");
    }
    return readFileSync6(fd, "utf8");
  } finally {
    closeSync3(fd);
  }
}
function protectedArtifactSize(path) {
  const flags = fsConstants3.O_RDONLY | (process.platform === "win32" ? 0 : fsConstants3.O_NOFOLLOW);
  try {
    const fd = openSync3(path, flags);
    try {
      const stat = fstatSync2(fd);
      if (!stat.isFile()) return null;
      if (process.platform !== "win32" && (stat.mode & 63) !== 0)
        return null;
      return stat.size;
    } finally {
      closeSync3(fd);
    }
  } catch {
    return null;
  }
}
function tokenArtifactIsUsable(path) {
  const size = protectedArtifactSize(path);
  return size !== null && size > 1;
}
function freezeGeneration(root, afterReadlink) {
  const current = join8(root, "current");
  try {
    if (!lstatSync2(current).isSymbolicLink()) return { state: "unavailable" };
  } catch (error) {
    return error.code === "ENOENT" ? { state: "absent" } : { state: "unavailable" };
  }
  try {
    const target = readlinkSync(current);
    const match = CURRENT_TARGET_PATTERN.exec(target);
    if (!match) return { state: "unavailable" };
    const generations = join8(root, "generations");
    const generation = join8(root, target);
    const generationsStat = lstatSync2(generations);
    const generationStat = lstatSync2(generation);
    if (generationsStat.isSymbolicLink() || !generationsStat.isDirectory() || generationStat.isSymbolicLink() || !generationStat.isDirectory()) {
      return { state: "unavailable" };
    }
    afterReadlink?.();
    return {
      state: "selected",
      path: generation,
      revision: match[1],
      deliveryId: match[2]
    };
  } catch {
    return { state: "unavailable" };
  }
}
function selectFrozenGeneration(configDir, afterReadlink) {
  const framework = freezeGeneration(
    join8(configDir, "github-grants"),
    afterReadlink
  );
  if (framework.state !== "absent") return framework;
  return freezeGeneration(
    join8(dirname(configDir), "github-grants"),
    afterReadlink
  );
}
function parseGenerationHeader(state, manifest, frozen) {
  if (!isRecord(state) || state.protocolVersion !== 5) return null;
  if (state.deliveryId !== frozen.deliveryId) return null;
  if (state.grantSetRevision !== frozen.revision) return null;
  if (!Array.isArray(state.grants) || !manifest.endsWith("\n")) return null;
  const body = manifest.slice(0, -1);
  const lines = body === "" ? [] : body.split("\n");
  if (lines.length !== state.grants.length) return null;
  return { grants: state.grants, lines };
}
function managedGrant(raw) {
  return {
    grantId: raw.grantId,
    agentId: raw.agentId,
    owner: raw.owner,
    host: raw.host === void 0 || raw.host === "" ? "github.com" : raw.host,
    pathPrefix: raw.pathPrefix === void 0 ? "" : raw.pathPrefix,
    mode: raw.mode,
    repositories: raw.repositoryNames,
    scopedTokenId: raw.scopedTokenId,
    expiresAt: raw.expiresAt
  };
}
function frameworkGrant(raw) {
  if (raw.provider !== "github" && raw.provider !== "gitlab" || raw.status !== "valid") {
    return null;
  }
  const scope = isRecord(raw.scope) ? raw.scope : {};
  if (raw.provider === "gitlab") {
    if (typeof raw.host !== "string" || typeof raw.path_prefix !== "string") {
      return null;
    }
    const host = raw.host.toLowerCase();
    const pathPrefix = raw.path_prefix.toLowerCase();
    return {
      grantId: raw.grant_id,
      agentId: raw.agent_id,
      owner: gitRoutingKey(host, pathPrefix),
      host,
      pathPrefix,
      mode: scope.mode,
      repositories: scope.repository_names,
      scopedTokenId: raw.scoped_token_id,
      expiresAt: raw.expires_at
    };
  }
  return {
    grantId: raw.grant_id,
    agentId: raw.agent_id,
    owner: raw.github_org_login,
    host: "github.com",
    pathPrefix: "",
    mode: scope.mode,
    repositories: scope.repository_names,
    scopedTokenId: raw.scoped_token_id,
    expiresAt: raw.expires_at
  };
}
function validGrantScope(grant, github) {
  if (grant.mode === "all") {
    if (grant.repositories !== void 0 && (!Array.isArray(grant.repositories) || grant.repositories.length > 0)) {
      return false;
    }
    grant.repositories = [];
    return true;
  }
  if (grant.mode !== "selected" || !Array.isArray(grant.repositories) || grant.repositories.length === 0) {
    return false;
  }
  const repositories = /* @__PURE__ */ new Set();
  for (const repo of grant.repositories) {
    if (typeof repo !== "string" || repo !== repo.toLowerCase()) return false;
    if (github) {
      const [owner, name, ...extra] = repo.split("/");
      if (owner !== grant.owner || !name || extra.length > 0) return false;
    } else {
      if (!repo.startsWith(`${grant.pathPrefix}/`)) return false;
      const rest = repo.slice(grant.pathPrefix.length + 1);
      if (!rest.split("/").every(isPathSegment)) return false;
    }
    if (repositories.has(repo)) return false;
    repositories.add(repo);
  }
  return repositories.size === grant.repositories.length;
}
function validNormalizedGrant(grant, allowExpired = false) {
  if (!UUID_PATTERN.test(grant.grantId) || !UUID_PATTERN.test(grant.agentId)) {
    return false;
  }
  if (typeof grant.owner !== "string" || !grant.owner || grant.owner.trim() !== grant.owner) {
    return false;
  }
  if (typeof grant.host !== "string" || typeof grant.pathPrefix !== "string" || !isGrantHost(grant.host) || grant.host === "gist.github.com") {
    return false;
  }
  if (!grant.scopedTokenId.trim() || !Number.isFinite(Date.parse(grant.expiresAt))) {
    return false;
  }
  const github = grant.host === "github.com";
  if (github) {
    grant.owner = grant.owner.toLowerCase();
    if (!isPathSegment(grant.owner)) return false;
    if (grant.pathPrefix === "") grant.pathPrefix = grant.owner;
    if (grant.pathPrefix !== grant.owner) return false;
  } else {
    if (grant.pathPrefix === "") grant.pathPrefix = grant.owner;
    if (!isPathPrefix(grant.pathPrefix)) return false;
    if (grant.owner !== gitRoutingKey(grant.host, grant.pathPrefix)) {
      return false;
    }
  }
  if (!allowExpired && Date.parse(grant.expiresAt) <= Date.now()) return false;
  return validGrantScope(grant, github);
}
function normalizeGrant(raw, revision, allowExpired = false) {
  if (!isRecord(raw)) return null;
  const managed = typeof raw.grantId === "string";
  if (!managed && raw.grant_set_revision !== revision) return null;
  const grant = managed ? managedGrant(raw) : frameworkGrant(raw);
  if (!grant || !validNormalizedGrant(grant, allowExpired)) return null;
  return grant;
}
function matchManifestGrant(generationPath, fields, grant, seen) {
  let host;
  let pathPrefix;
  if (fields.length === 5) {
    host = "github.com";
    pathPrefix = fields[0];
  } else if (fields.length === 7) {
    host = fields[5];
    pathPrefix = fields[6];
    if (fields[0] !== gitRoutingKey(host, pathPrefix)) return null;
  } else {
    return null;
  }
  if (host !== grant.host || pathPrefix !== grant.pathPrefix) return null;
  const [owner, grantId, tokenRelative, mode, repositories] = fields;
  if (seen.has(grantId) || grantId !== grant.grantId) return null;
  if (owner !== grant.owner || mode !== grant.mode) return null;
  if (repositories !== grant.repositories.join(",")) return null;
  if (tokenRelative !== `tokens/${grantId}`) return null;
  if (!tokenArtifactIsUsable(join8(generationPath, tokenRelative))) return null;
  seen.add(grantId);
  return grant;
}
function resolveFromGeneration(frozen, state, manifest, remote, agentId) {
  const header = parseGenerationHeader(state, manifest, frozen);
  if (!header) return { state: "unavailable" };
  const seen = /* @__PURE__ */ new Set();
  const seenOwners = /* @__PURE__ */ new Set();
  const pathSegments = remote.path.split("/").length;
  let selected;
  let selectedDepth = 0;
  for (let index = 0; index < header.lines.length; index++) {
    const fields = header.lines[index].split("	");
    const grant = normalizeGrant(header.grants[index], frozen.revision, true);
    if (!grant || grant.agentId !== agentId || seenOwners.has(grant.owner)) {
      return { state: "unavailable" };
    }
    const matched = matchManifestGrant(frozen.path, fields, grant, seen);
    if (!matched) return { state: "unavailable" };
    seenOwners.add(grant.owner);
    const depth = matched.pathPrefix.split("/").length;
    const covers = matched.host === remote.host && remote.path.startsWith(`${matched.pathPrefix}/`) && (matched.host !== "github.com" || pathSegments === 2) && (matched.mode === "all" || matched.repositories.includes(remote.path));
    if (covers && depth > selectedDepth) {
      selected = matched;
      selectedDepth = depth;
    }
  }
  if (!selected) return { state: "unavailable" };
  return {
    state: Date.parse(selected.expiresAt) <= Date.now() ? "expired" : "available",
    scopedTokenId: selected.scopedTokenId,
    expiresAt: selected.expiresAt
  };
}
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
function resolveActiveGithubGrantCredential(configDir, remoteUrl, agentId, options = {}) {
  const selected = selectFrozenGeneration(
    configDir,
    options.afterCurrentReadlink
  );
  if (selected.state !== "selected") return selected;
  const remote = remoteUrl ? parseGitRemote(remoteUrl) : null;
  if (!remote) return { state: "unattributed" };
  let manifest = null;
  try {
    manifest = readPrivateConfigFile(join8(selected.path, "manifest.tsv"));
  } catch {
    manifest = null;
  }
  if (remote.host !== "github.com" && (manifest === null || !manifestGrantHosts(manifest).has(remote.host))) {
    return { state: "unattributed" };
  }
  if (manifest === null) return { state: "unavailable" };
  try {
    const state = JSON.parse(
      readPrivateConfigFile(join8(selected.path, "state.json"))
    );
    return resolveFromGeneration(selected, state, manifest, remote, agentId);
  } catch {
    return { state: "unavailable" };
  }
}

// ../coding-agent-core/src/lib/commit-report-repository.ts
var DEFAULT_REPORT_HOSTS = { "github.com": "github" };
var SEGMENT = /^[a-z0-9_.][a-z0-9_.-]*$/;
var MAX_SEGMENTS = 22;
function repositoryPath(rawPath) {
  const path = rawPath.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
  const segments = path.split("/");
  if (segments.length < 2 || segments.length > MAX_SEGMENTS) return null;
  if (!segments.every((s) => SEGMENT.test(s) && !/^\.+$/.test(s))) {
    return null;
  }
  return path;
}
function hostAndPath(raw) {
  const trimmed = raw.trim();
  const scp = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/.exec(trimmed);
  if (scp) return { host: scp[1].toLowerCase(), path: scp[2] };
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (!["https:", "http:", "ssh:"].includes(url.protocol)) return null;
  return { host: url.hostname.toLowerCase(), path: url.pathname };
}
function reportRepository(remoteUrl, hosts = DEFAULT_REPORT_HOSTS) {
  if (!remoteUrl || typeof remoteUrl !== "string") return null;
  const github = canonicalizeGitRemote(remoteUrl);
  if (github) {
    return hosts[github.host] === "github" ? {
      forge: "github",
      host: github.host,
      name: `${github.owner}/${github.repo}`
    } : null;
  }
  const parsed = hostAndPath(remoteUrl);
  if (!parsed) return null;
  const forge = Object.hasOwn(hosts, parsed.host) ? hosts[parsed.host] : null;
  if (forge !== "gitlab") return null;
  const name = repositoryPath(parsed.path);
  return name ? { forge, host: parsed.host, name } : null;
}
function isGithubComRepository(repository) {
  return repository.forge === "github" && repository.host === "github.com";
}
function grantedGitlabRepository(remoteUrl, configDir, agentId) {
  if (!configDir || !/^https:\/\//i.test(remoteUrl.trim())) return null;
  const remote = parseGitRemote(remoteUrl);
  if (!remote || remote.host === "github.com" || remote.isSsh) return null;
  const grant = resolveActiveGithubGrantCredential(
    configDir,
    remoteUrl,
    agentId
  );
  if (grant.state !== "available") return null;
  return { forge: "gitlab", host: remote.host, name: remote.path };
}

// ../coding-agent-core/src/lib/diff-overlap.ts
function linesAddedByEdit(edit) {
  const before = /* @__PURE__ */ new Set();
  for (const line of edit.contentBefore.split("\n")) {
    if (line.length > 0) before.add(line);
  }
  const added = [];
  for (const line of edit.contentAfter.split("\n")) {
    if (line.length === 0) continue;
    if (!before.has(line)) added.push(line);
  }
  return added;
}
function computeAttribution(input) {
  const perFile = {};
  let totalAttributed = 0;
  let totalLines = 0;
  for (const [path, diff] of Object.entries(input.commitDiffByFile)) {
    const edits = input.agentEditsByFile[path] ?? [];
    const editAddedArrays = edits.map((e) => ({ added: linesAddedByEdit(e), timestamp: e.timestamp })).sort((a, b) => a.timestamp < b.timestamp ? 1 : -1);
    const changed = diff.addedLines.filter((l) => l.length > 0);
    const total = changed.length;
    const remaining = /* @__PURE__ */ new Map();
    for (const e of editAddedArrays) {
      for (const line of e.added) {
        remaining.set(line, (remaining.get(line) ?? 0) + 1);
      }
    }
    let attributed = 0;
    for (const line of changed) {
      const count = remaining.get(line) ?? 0;
      if (count > 0) {
        attributed++;
        remaining.set(line, count - 1);
      }
    }
    perFile[path] = {
      totalLines: total,
      attributedLines: attributed,
      percentage: total === 0 ? 0 : attributed / total
    };
    totalAttributed += attributed;
    totalLines += total;
  }
  return {
    overallPercentage: totalLines === 0 ? 0 : totalAttributed / totalLines,
    agentAttributedLines: totalAttributed,
    totalChangedLines: totalLines,
    perFile
  };
}

// ../coding-agent-core/src/lib/commit-observation-emitter.ts
function normalizePath(p) {
  return posix3.normalize(p).replace(/^\.\//, "");
}
var TOO_LONG_TASK_ID = "invalid:too_long";
function requestMember(request) {
  if (request.context === "watcher") return { context: "watcher" };
  const taskId = request.taskId?.trim() ?? "";
  if (taskId.length === 0) return { context: request.context };
  return {
    context: request.context,
    task_id: taskId.length <= 128 ? taskId : TOO_LONG_TASK_ID
  };
}
function sessionTaskId(env = process.env) {
  const value = env.SPELLGUARD_TASK_ID?.trim();
  return value ? value : null;
}
function defaultSleep(ms) {
  return new Promise((resolve6) => setTimeout(resolve6, ms));
}
var AGENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function agentReportFor(input) {
  if (!AGENT_UUID.test(input.agentId)) return null;
  try {
    await ensureReportKey({
      configDir: input.configDir,
      agentId: input.agentId,
      agentSecret: input.agentSecret,
      baseUrl: input.apiBase,
      plugin: input.plugin,
      fetchImpl: input.fetch
    });
    return await buildAgentReport({
      profile: input.profile,
      configDir: input.configDir,
      agentId: input.agentId,
      sessionId: input.sessionId,
      repoRoot: input.repoRoot,
      hookStated: input.hookStated,
      commit: {
        repositoryHost: input.repositoryHost,
        repoFullName: input.repoFullName,
        commitSha: input.commitSha,
        arrival: input.arrival ?? null,
        attribution: input.attribution
      }
    });
  } catch (err) {
    console.error("[commit-observation-emitter] agent report not built:", {
      sha: input.commitSha,
      error: err instanceof Error ? err.message : String(err)
    });
    return null;
  }
}
function refusalCode(error) {
  return error?.error?.code;
}
async function emitCommitObservation(input) {
  const repository = reportRepository(input.remoteUrl, input.reportHosts) ?? (input.reportHosts ? null : grantedGitlabRepository(
    input.remoteUrl,
    input.configDir,
    input.agentId
  ));
  if (!repository) return;
  const githubCom = isGithubComRepository(repository);
  const repoFullName = githubCom ? repository.name : `${repository.host}/${repository.name}`;
  let rawCommitDiff;
  try {
    rawCommitDiff = await input.diffProvider(input.commitEvent.sha);
  } catch (err) {
    console.error(
      "[commit-observation-emitter] diffProvider failed:",
      { sha: input.commitEvent.sha, repo_full_name: repoFullName },
      err
    );
    return;
  }
  const commitDiffByFile = {};
  for (const [k, v] of Object.entries(rawCommitDiff)) {
    commitDiffByFile[normalizePath(k)] = v;
  }
  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1e3).toISOString();
  let edits;
  try {
    const agentId = input.sessionContext.agentId;
    const spansNow = () => input.store.querySpansAllAgents({
      workingDir: input.workingDir,
      sinceIso
    });
    const own = await input.store.queryByDir({
      workingDir: input.workingDir,
      agentId,
      sinceIso
    });
    let spans = await spansNow();
    const delay2 = contestSettleDelayMs(own, spans, agentId, Date.now());
    if (delay2 > 0) {
      await (input.sleep ?? defaultSleep)(delay2);
      spans = await spansNow();
    }
    edits = uncontestedEdits(own, spans);
  } catch (err) {
    console.error(
      "[commit-observation-emitter] store.queryByDir failed:",
      { sha: input.commitEvent.sha, repo_full_name: repoFullName },
      err
    );
    return;
  }
  const agentEditsByFile = {};
  for (const e of edits) {
    const key = normalizePath(e.filePath);
    agentEditsByFile[key] ??= [];
    agentEditsByFile[key].push({
      // Carry contentBefore through to computeAttribution so it
      // can derive "lines this edit actually added" (and not over-attribute
      // boilerplate the agent merely preserved).
      contentBefore: e.contentBefore.replace(/\r\n/g, "\n"),
      contentAfter: e.contentAfter.replace(/\r\n/g, "\n"),
      timestamp: e.timestamp
    });
  }
  const attribution = computeAttribution({
    commitDiffByFile,
    agentEditsByFile
  });
  const hasAgentAttribution = attribution.overallPercentage > 0;
  const payload = {
    kind: "commit_observation",
    commit_sha: input.commitEvent.sha,
    // A GitHub.com report keeps the `repo_full_name` every server reads. Any
    // other names its forge, host and path in `repository`, which a server
    // from before #2282 refuses rather than misfiling under GitHub.
    ...githubCom ? { repo_full_name: repository.name } : { repository: { ...repository } },
    branch: input.commitEvent.branch,
    parent_sha: input.commitEvent.parentSha,
    // `parentShas` carries every parent for merge commits, alongside
    // `parent_sha`, so the server endpoint can record all parents.
    parent_shas: input.commitEvent.parentShas,
    authored_at: input.commitEvent.authoredAt,
    // Author/committer metadata flows through the plugin path so
    // the activity feed can render meaningful "by <name>" text on commits
    // that never get audit-log expansion (e.g. SSH push from a non-Enterprise
    // org). Read from the local git via readCommitMeta in commit-watcher.
    author_name: input.commitEvent.authorName,
    author_email: input.commitEvent.authorEmail,
    committed_at: input.commitEvent.committedAt,
    committer_name: input.commitEvent.committerName,
    committer_email: input.commitEvent.committerEmail,
    message: input.commitEvent.message,
    session_id: input.sessionContext.sessionId,
    // How the commit reached this machine, and which plugin says so (#2283).
    // The server counts a report against the unregistered-agent rule only
    // when this machine made the commit.
    arrival: input.commitEvent.arrival,
    plugin: input.plugin
  };
  if (input.request) payload.request = requestMember(input.request);
  if (hasAgentAttribution) {
    payload.agent_id = input.sessionContext.agentId;
    payload.agent_attribution = {
      overall_percentage: attribution.overallPercentage,
      agent_attributed_lines: attribution.agentAttributedLines,
      total_changed_lines: attribution.totalChangedLines,
      // Server schema is z.array(PerFileAttributionEntry) keyed on
      // `path`. The diff-overlap algorithm returns Record<path, ...> for
      // O(1) lookup; convert here at the wire boundary.
      per_file: Object.entries(attribution.perFile).map(([path, v]) => ({
        path,
        agentLines: v.attributedLines,
        totalLines: v.totalLines,
        percentage: v.percentage
      }))
    };
  }
  const agentReport = !input.configDir || !input.reportProfile || repository.host !== "github.com" && repository.host !== "gitlab.com" ? null : await agentReportFor({
    apiBase: input.apiBase,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetch: input.fetch,
    // Only a framework that signs agent reports passes a profile, and
    // the profile names it.
    plugin: input.reportProfile.plugin,
    profile: input.reportProfile,
    configDir: input.configDir,
    sessionId: input.sessionContext.sessionId,
    repoRoot: input.workingDir,
    repositoryHost: repository.host,
    repoFullName: repository.name,
    commitSha: input.commitEvent.sha,
    arrival: input.commitEvent.arrival,
    attribution: hasAgentAttribution ? {
      agentAttributedLines: attribution.agentAttributedLines,
      totalChangedLines: attribution.totalChangedLines,
      files: Object.keys(attribution.perFile).length
    } : null,
    hookStated: input.hookStated
  });
  if (agentReport) payload.agent_report = agentReport;
  const api = createManagementClient({
    baseUrl: input.apiBase,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetchImpl: input.fetch
  });
  try {
    let { error, response } = await api.POST("/observations/commit", {
      body: payload
    });
    const code = response.status === 422 || response.status === 400 ? refusalCode(error) ?? "validation_error" : void 0;
    if (agentReport && (code === "report_signature_invalid" || code === "agent_report_mismatch" || response.status === 400)) {
      console.error("[commit-observation-emitter] agent report refused:", {
        code,
        sha: input.commitEvent.sha,
        repo_full_name: repoFullName
      });
      const retryPayload = code === "report_signature_invalid" ? { ...payload, agent_report: { text: agentReport.text } } : (({ agent_report: _dropped, ...rest }) => rest)(payload);
      ({ error, response } = await api.POST("/observations/commit", {
        body: retryPayload
      }));
    }
    if (error) {
      console.error("[commit-observation-emitter] POST failed:", {
        status: response.status,
        sha: input.commitEvent.sha,
        repo_full_name: repoFullName
      });
      return;
    }
  } catch (err) {
    console.error(
      "[commit-observation-emitter] POST failed:",
      { sha: input.commitEvent.sha, repo_full_name: repoFullName },
      err
    );
    return;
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
      const delimiter2 = readWord(redirection.next);
      const text = command.slice(redirection.next, delimiter2?.next);
      if (!delimiter2 || expandingDelimiter(text)) return null;
      heredocs.push({
        delimiter: delimiter2.value,
        stripTabs: redirection.stripTabs,
        expand: !delimiter2.quoted,
        owner: segments.length
      });
      return delimiter2.next;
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
function segmentXargsMode(words) {
  const position = commandPosition(words);
  return position < 0 ? "none" : xargsModeAt(words, position);
}
function segmentAssignments(words) {
  const position = commandPosition(words);
  const assignments = /* @__PURE__ */ new Map();
  const end = position < 0 ? words.length : position;
  for (const word of words.slice(0, end)) {
    const match = ASSIGNMENT_RE.exec(word);
    if (match) assignments.set(match[1], match[2]);
  }
  return assignments;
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
function assignedNames(segments) {
  return new Set(assignedValues(flattenShellSegments(segments)).keys());
}
var IN_SHELL_PREFIXES = /* @__PURE__ */ new Set([
  "command",
  "builtin",
  "time"
]);
function inShellCommandIndex(words, names) {
  let index = skipOpeners(words, 0);
  while (IN_SHELL_PREFIXES.has(words[index] ?? "")) {
    const prefix = words[index];
    index = skipInShellOptions(words, skipOpeners(words, index + 1), prefix);
    if (index < 0) return index;
  }
  return names.has(words[index] ?? "") ? index : -1;
}
function skipInShellOptions(words, from, prefix) {
  let index = from;
  while (words[index]?.startsWith("-")) {
    const word = words[index];
    if (/^-[A-Za-z]*[vV]/.test(word)) return -1;
    const takesP = prefix !== "builtin" && word === "-p";
    if (word !== "--" && !takesP) return UNKNOWN_IN_SHELL;
    index++;
  }
  return index;
}
var UNKNOWN_IN_SHELL = -2;
function definesFunction(segments) {
  return definedFunctions(flattenShellSegments(segments)).size > 0;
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
function segmentXargsReplaceString(words) {
  const position = commandPosition(words);
  return position < 0 ? null : xargsReplaceString(words, position);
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
var REMOTE_WRITES = /* @__PURE__ */ new Set([
  "add",
  "set-url",
  "rename",
  "remove",
  "rm"
]);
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
function gitConfigWriteReason(words) {
  const git = parseGitCommand(words);
  if (git?.subcommand === "remote") {
    const action = git.args.find((arg) => !arg.startsWith("-")) ?? "";
    return REMOTE_WRITES.has(action) ? `an earlier step changes a git remote (git remote ${action})` : null;
  }
  if (git?.subcommand !== "config") return null;
  return configArgsWrite(git.args) ? "an earlier step changes git configuration (git config)" : null;
}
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
  const count = (test) => flat.filter(({ words }) => test(words)).length;
  const configWrites = count(gitConfigAliasWrite);
  const environment = count(
    (words) => words.some((word) => GIT_ALIAS_ENVIRONMENT.test(word))
  );
  const gitCalls = count((words) => parseGitCommand(words) !== null);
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
var UNPARSEABLE_MATERIALIZE_SCAN = /\bgit\b[^\n;&|]*\b(?:merge|rebase|cherry-pick|revert|pull|reset|restore|stash|checkout|switch)\b/;
var UNPARSEABLE_AMEND_SCAN = /--amend\b/;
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
function mayMaterializeAtRuntime(words, values) {
  const position = commandPosition(words);
  if (position < 0) return false;
  if (isRuntimeProgram(words[position])) {
    return words.slice(position).flatMap((word) => candidateTokens(word, values)).some((token) => MATERIALIZING_WORDS.has(token));
  }
  if (commandName(words[position]) !== "git") return false;
  return gitSubcommandReason(words, position) !== null;
}
function detectTreeMaterializingGitOp(cmd) {
  if (typeof cmd !== "string" || cmd.length === 0) return false;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  if (tokenized.failure === "too-deep") return true;
  if (tokenized.failure) return UNPARSEABLE_MATERIALIZE_SCAN.test(cmd);
  const flat = flattenShellSegments(tokenized.segments);
  const values = assignedValues(flat);
  if (flat.some(({ words }) => mayMaterializeAtRuntime(words, values))) {
    return true;
  }
  return flat.some(({ words }) => {
    const git = parseGitCommand(words);
    if (!git?.subcommand) return false;
    if (MATERIALIZING_SUBCOMMANDS.has(git.subcommand)) return true;
    if (git.subcommand === "stash")
      return git.args[0] === "pop" || git.args[0] === "apply";
    if (git.subcommand !== "checkout" && git.subcommand !== "switch")
      return false;
    return !git.args.some((arg) => NEW_BRANCH_FLAGS.includes(arg));
  });
}
function isAmendCommit(cmd) {
  if (typeof cmd !== "string" || cmd.length === 0) return false;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  if (tokenized.failure === "too-deep") return true;
  if (tokenized.failure) {
    return UNPARSEABLE_GIT_SCAN.test(cmd) && UNPARSEABLE_AMEND_SCAN.test(cmd);
  }
  return flattenShellSegments(tokenized.segments).some(({ words }) => {
    const git = parseGitCommand(words);
    if (git?.subcommand !== "commit") return false;
    return git.args.some(
      (arg) => arg === "--amend" || arg.startsWith("--amend=")
    );
  });
}

// ../coding-agent-core/src/lib/git-root.ts
import { execFileSync as execFileSync3 } from "node:child_process";
function resolveGitRoot(cwd) {
  try {
    return execFileSync3("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return cwd;
  }
}

// ../coding-agent-core/src/lib/git-show-parser.ts
var DIFF_HEADER = /^diff --git /;
var PLUS_PLUS_PLUS = /^\+\+\+ (?:b\/(.+)|\/dev\/null\s*$)/;
var MINUS_MINUS_MINUS = /^--- (?:a\/(.+)|\/dev\/null\s*$)/;
var METADATA_PREFIXES = [
  "@@",
  "index ",
  "similarity index ",
  "rename from ",
  "rename to ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "Binary files ",
  "\\ No newline at end of file"
];
function isMetadataLine(line) {
  for (const prefix of METADATA_PREFIXES) {
    if (line.startsWith(prefix)) return true;
  }
  return false;
}
function parseShowDiff(output) {
  const result = {};
  let current = null;
  let aPath = null;
  let inDiffSection = false;
  for (const line of output.split("\n")) {
    if (DIFF_HEADER.test(line)) {
      current = null;
      aPath = null;
      inDiffSection = true;
      continue;
    }
    if (!inDiffSection) continue;
    const minusMatch = MINUS_MINUS_MINUS.exec(line);
    if (minusMatch) {
      aPath = minusMatch[1] ?? null;
      continue;
    }
    const plusMatch = PLUS_PLUS_PLUS.exec(line);
    if (plusMatch) {
      const path = plusMatch[1] ?? aPath;
      if (path) {
        current = result[path] ?? { addedLines: [], removedLines: [] };
        result[path] = current;
      } else {
        current = null;
      }
      continue;
    }
    if (!current || isMetadataLine(line)) continue;
    if (line.startsWith("+")) {
      current.addedLines.push(line.slice(1));
    } else if (line.startsWith("-")) {
      current.removedLines.push(line.slice(1));
    }
  }
  return result;
}

// ../coding-agent-core/src/lib/github-command-target.ts
import { homedir as homedir3 } from "node:os";
import { isAbsolute, join as join9, resolve as resolvePath } from "node:path";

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
var UNREADABLE_SHELL_COMMAND_MESSAGE = "Spellguard could not read the command this shell tool runs, so it cannot check the GitHub credential for it, and the call is blocked. The host sent the shell call in a shape Spellguard does not recognise. This is NOT a credential failure: nothing needs repairing or re-authorizing.";
var MAX_SHELL_COMMAND_LENGTH = 128 * 1024;
var OVERLONG_SHELL_COMMAND_MESSAGE = `This shell command is longer than the ${MAX_SHELL_COMMAND_LENGTH.toLocaleString("en-US")} characters Spellguard reads, so it cannot check the GitHub credential for it, and the call is blocked. Write long content to a file with the file-editing tool, or split the command into shorter ones. This is NOT a credential failure: nothing needs repairing or re-authorizing.`;
var NON_SHELL_COMMAND_TOOLS = /* @__PURE__ */ new Set(["apply_patch"]);
var COMMAND_FIELDS = ["command", "cmd", "CommandLine", "command_line"];
var EXECUTION_DIRECTORY_FIELDS = [
  "workdir",
  "cwd",
  "working_directory",
  "Cwd"
];
var POWERSHELL_GIT_ENVIRONMENT = /env:\s*[\\/]?\{?\s*GIT_|\[(?:system\.)?environment\]/i;
var POWERSHELL_LOCATION = /(?:^|[;|&{(\n=,])\s*(?:cd|chdir|sl|set-location|pushd|push-location|popd|pop-location)(?![\w-])|\.SetLocation\b|\.InvokeScript\b|currentdirectory|\biex\b|invoke-expression|invoke-command|\bicm\b|\[scriptblock\]|(?:^|[\s;&|({])[&.]\s*[($'"]|\s-C\s+\S*\\|--git-dir|--work-tree/i;
function powerShellRisk(toolName, args) {
  if (!/powershell|pwsh/i.test(toolName)) return "none";
  const text = args.join(" ");
  if (POWERSHELL_GIT_ENVIRONMENT.test(text)) return "git-environment";
  return POWERSHELL_LOCATION.test(text) ? "location" : "none";
}
function isShellCommandTool(toolName) {
  return !NON_SHELL_COMMAND_TOOLS.has(toolName);
}
function readShellCommand(toolName, toolInput) {
  if (!isShellCommandTool(toolName)) return { kind: "none" };
  const commands = /* @__PURE__ */ new Set();
  for (const field of COMMAND_FIELDS) {
    const command = commandLineOf(toolInput[field], toolInput.args);
    if (command !== void 0) commands.add(command);
  }
  if (commands.size === 1) {
    const [command] = commands;
    return command.length > MAX_SHELL_COMMAND_LENGTH ? { kind: "unreadable", message: OVERLONG_SHELL_COMMAND_MESSAGE } : { kind: "command", command };
  }
  const unreadable = {
    kind: "unreadable",
    message: UNREADABLE_SHELL_COMMAND_MESSAGE
  };
  if (commands.size > 1) return unreadable;
  return SHELL_TOOL_NAME_SET.has(toolName) ? unreadable : { kind: "none" };
}
function shellExecutionDirectoryOf(toolInput) {
  const named = /* @__PURE__ */ new Set();
  for (const field of EXECUTION_DIRECTORY_FIELDS) {
    const value = toolInput[field];
    if (typeof value === "string" && value.length > 0) named.add(value);
  }
  if (named.size === 0) return { kind: "unnamed" };
  if (named.size > 1) return { kind: "conflicting" };
  const [path] = named;
  return { kind: "named", path };
}
function commandLineOf(value, args) {
  if (typeof value === "string") {
    const rest = stringArray(args);
    return rest && rest.length > 0 ? [value, ...rest.map(quoteShellWord)].join(" ") : value;
  }
  const argv = stringArray(value);
  return argv && argv.length > 0 ? argv.map(quoteShellWord).join(" ") : void 0;
}
function stringArray(value) {
  return Array.isArray(value) && value.every((w) => typeof w === "string") ? value : void 0;
}
function quoteShellWord(word) {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word)) return word;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

// ../coding-agent-core/src/lib/github-command-target.ts
var PUSH_VALUE_OPTIONS = /* @__PURE__ */ new Set([
  "-o",
  "--push-option",
  "--receive-pack",
  "--exec"
]);
function literalPath(value) {
  if (value === void 0 || value.length === 0) return false;
  if (value.startsWith("-")) return false;
  if (value.includes("$") || value.includes("`")) return false;
  if (value.startsWith("~") && value !== "~" && !value.startsWith("~/")) {
    return false;
  }
  return true;
}
function expandHome(value) {
  if (value === "~") return homedir3();
  if (value.startsWith("~/")) return join9(homedir3(), value.slice(2));
  return value;
}
function isRootedPath(value) {
  return isAbsolute(value) || value === "~" || value.startsWith("~/");
}
function pushRepository(args) {
  const named = pushRepositoryWords(args);
  return named.positional ?? named.repoOption;
}
function pushRepositoryWords(args) {
  let repoOption;
  for (let index = 0; index < args.length; index++) {
    const word = args[index];
    if (word === "--") return { positional: args[index + 1], repoOption };
    if (!word.startsWith("-")) return { positional: word, repoOption };
    const option = readPushOption(word, args[index + 1]);
    if (option.repo !== void 0) repoOption = option.repo;
    if (option.consumesNext) index++;
  }
  return { repoOption };
}
var PUSH_LONG_OPTIONS = [
  "--all",
  "--branches",
  "--prune",
  "--mirror",
  "--dry-run",
  "--porcelain",
  "--delete",
  "--tags",
  "--follow-tags",
  "--signed",
  "--no-signed",
  "--atomic",
  "--no-atomic",
  "--push-option",
  "--receive-pack",
  "--exec",
  "--force",
  "--force-with-lease",
  "--no-force-with-lease",
  "--force-if-includes",
  "--no-force-if-includes",
  "--repo",
  "--set-upstream",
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
function pushLongOption(name) {
  if (PUSH_LONG_OPTIONS.includes(name)) return name;
  const matches = PUSH_LONG_OPTIONS.filter((option) => option.startsWith(name));
  return matches.length === 1 ? matches[0] : name;
}
function readPushOption(word, next) {
  if (!word.startsWith("--")) {
    return { consumesNext: /^-[A-Za-z0-9]*o$/.test(word) };
  }
  const equals = word.indexOf("=");
  const name = pushLongOption(equals < 0 ? word : word.slice(0, equals));
  const inline = equals < 0 ? void 0 : word.slice(equals + 1);
  const takesValue2 = name === "--repo" || PUSH_VALUE_OPTIONS.has(name);
  return {
    repo: name === "--repo" ? inline ?? next : void 0,
    consumesNext: takesValue2 && inline === void 0
  };
}
var GIT_REDIRECTING_ENV = /^(?:GIT_DIR|GIT_WORK_TREE|GIT_NAMESPACE|GIT_CONFIG\w*)$/;
function pushTargetHiddenReason(words, args) {
  for (const name of segmentAssignments(words).keys()) {
    if (GIT_REDIRECTING_ENV.test(name)) {
      return `the push sets ${name}, which can redirect which repository it writes to`;
    }
  }
  const mode = segmentXargsMode(words);
  if (mode === "none") return null;
  const { positional, repoOption } = pushRepositoryWords(args);
  const placeholder = segmentXargsReplaceString(words);
  const fromInput = mode === "append" ? positional === void 0 : placeholder !== null && [positional, repoOption].some((word) => word?.includes(placeholder));
  return fromInput || mode === "replace" && positional === void 0 ? "xargs adds words read from its input to the push, so the repository it writes to is not in the command text" : null;
}
var DIRECTORY_WORK_BUDGET = 1e6;
function resolveDirectory(work, base, relative2) {
  work.left -= base.length + relative2.length;
  return work.left < 0 ? null : resolvePath(base, relative2);
}
function applyChdirs(chdirs, cwd, work) {
  let effective = cwd;
  let absolute = false;
  for (const dir of chdirs) {
    if (!literalPath(dir)) return { cwd: null, absolute };
    if (isRootedPath(dir)) {
      effective = expandHome(dir);
      absolute = true;
    } else if (effective === null) {
      return { cwd: null, absolute };
    } else {
      effective = resolveDirectory(work, effective, dir);
      if (effective === null) return { cwd: null, absolute };
    }
  }
  return { cwd: effective, absolute };
}
function gitPushTarget(words, cwd, cwdFromCommand, work) {
  const git = parseGitCommand(words);
  if (git?.subcommand !== "push") return null;
  const moved = applyChdirs(git.chdirs, cwd, work);
  if (git.redirected) {
    return {
      cwd: moved.cwd,
      absoluteCwd: false,
      unattributed: "the push carries a git global option (-c / --git-dir / --work-tree / --namespace) that can redirect which remote it writes to"
    };
  }
  const hidden = pushTargetHiddenReason(words, git.args);
  if (hidden) {
    return { cwd: moved.cwd, absoluteCwd: false, unattributed: hidden };
  }
  return {
    cwd: moved.cwd,
    absoluteCwd: cwdFromCommand || moved.absolute,
    repository: pushRepository(git.args),
    pushArgs: git.args
  };
}
function ghMutationTarget(words, cwd, cwdFromCommand) {
  if (!isGhPrCreate(words)) return null;
  const unattributed = (reason) => ({
    cwd,
    absoluteCwd: false,
    unattributed: reason
  });
  if (segmentXargsMode(words) !== "none") {
    return unattributed(
      "xargs adds words read from its input to `gh pr create`, so the repository it writes to is not in the command text"
    );
  }
  const assignments = segmentAssignments(words);
  if (assignments.has("GH_HOST")) {
    return unattributed(
      "`gh pr create` runs with GH_HOST set for another host"
    );
  }
  const flagged = ghRepositoryFlag(words);
  if (flagged === null) {
    return unattributed("`gh pr create --repo` was given no repository");
  }
  const repository = flagged ?? assignments.get("GH_REPO");
  return repository === void 0 ? { cwd, absoluteCwd: cwdFromCommand } : { cwd, absoluteCwd: true, repository, explicitGhRepository: true };
}
function ghRepositoryFlag(words) {
  const ghIndex = commandWordIndex(words, "gh");
  let repository;
  for (let index = ghIndex + 1; index < words.length; index++) {
    const word = words[index];
    if (word === "--repo" || word === "-R") {
      repository = words[index + 1] || null;
      index++;
    } else if (word.startsWith("--repo=")) {
      repository = word.slice("--repo=".length) || null;
    } else if (word.startsWith("-R") && word.length > 2) {
      repository = word.slice(2);
    }
  }
  return repository;
}
var CD_OPTIONS = /* @__PURE__ */ new Set(["-L", "-P", "-e", "-@", "--"]);
var DIRECTORY_COMMANDS = /* @__PURE__ */ new Set([
  "cd",
  "pushd",
  "popd"
]);
function applyDirectoryChange(words, cwd, cdpath, work) {
  const at = inShellCommandIndex(words, DIRECTORY_COMMANDS);
  if (at === UNKNOWN_IN_SHELL) return { cwd: null, absolute: false };
  if (at < 0 || words[at] === "pushd" && words.includes("-n")) return null;
  const args = words.slice(at + 1);
  const operands = args.filter((word) => !word.startsWith("-"));
  const [operand] = operands;
  const strange = args.some(
    (word) => word.startsWith("-") && !CD_OPTIONS.has(word)
  );
  const unknown = strange || words[at] === "popd" || operands.length !== 1 || operand === void 0 || operand.startsWith("+") || !literalPath(operand);
  if (unknown) return { cwd: null, absolute: false };
  if (isRootedPath(operand)) {
    return { cwd: expandHome(operand), absolute: true };
  }
  const searched = cdpath && !/^\.\.?(?:\/|$)/.test(operand);
  if (cwd === null || searched) return { cwd: null, absolute: false };
  return { cwd: resolveDirectory(work, cwd, operand), absolute: false };
}
var MAX_GIT_LOOKUPS = 24;
function gitLookups(exec) {
  return { exec, answers: /* @__PURE__ */ new Map(), refused: false };
}
function run(git, cwd, command) {
  const key = `${cwd}\0${command}`;
  if (git.answers.has(key)) return git.answers.get(key);
  if (git.answers.size >= MAX_GIT_LOOKUPS) {
    git.refused = true;
    return void 0;
  }
  let answer;
  try {
    answer = git.exec(command, { cwd, encoding: "utf8" }).trim() || void 0;
  } catch {
    answer = void 0;
  }
  git.answers.set(key, answer);
  return answer;
}
function namedRemoteUrl(git, cwd, name) {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return void 0;
  return run(git, cwd, `git remote get-url --push ${name}`);
}
function defaultRemoteName(git, cwd) {
  const branch = run(git, cwd, "git symbolic-ref --quiet --short HEAD");
  if (branch && /^[A-Za-z0-9._/-]+$/.test(branch)) {
    const pushRemote = run(
      git,
      cwd,
      `git config --get branch.${branch}.pushRemote`
    );
    if (pushRemote) return pushRemote;
  }
  const pushDefault = run(git, cwd, "git config --get remote.pushDefault");
  if (pushDefault) return pushDefault;
  if (branch && /^[A-Za-z0-9._/-]+$/.test(branch)) {
    const remote = run(git, cwd, `git config --get branch.${branch}.remote`);
    if (remote && remote !== ".") return remote;
  }
  const remotes = run(git, cwd, "git remote")?.split(/\s+/).filter(Boolean) ?? [];
  if (remotes.length === 1) return remotes[0];
  return remotes.includes("origin") ? "origin" : void 0;
}
function repositoryToUrl(git, cwd, target) {
  const { repository } = target;
  if (parseGitRemote(repository)) return repository;
  if (/^[^/\s]+\/[^/\s]+$/.test(repository)) {
    return target.explicitGhRepository ? `https://github.com/${repository}` : void 0;
  }
  return cwd === null ? void 0 : namedRemoteUrl(git, cwd, repository);
}
function remoteUrlForCwd(git, cwd) {
  const remote = defaultRemoteName(git, cwd);
  return remote ? namedRemoteUrl(git, cwd, remote) : void 0;
}
function commandWideRedirect(kind, words, state) {
  if (state.configChanged) return state.configChanged;
  const prefix = segmentAssignments(words);
  for (const name of state.assigned) {
    if (prefix.has(name)) continue;
    if (kind === "git" && GIT_REDIRECTING_ENV.test(name)) {
      return `the command sets ${name}, which can redirect which repository a push writes to`;
    }
    if (kind === "gh" && (name === "GH_REPO" || name === "GH_HOST")) {
      return `the command sets ${name}, which can change which repository \`gh pr create\` writes to`;
    }
  }
  return null;
}
function segmentTarget(words, state) {
  const push = gitPushTarget(
    words,
    state.cwd,
    state.cwdFromCommand,
    state.directoryWork
  );
  const target = push ?? ghMutationTarget(words, state.cwd, state.cwdFromCommand);
  if (!target || target.unattributed) return target;
  if (push && state.commitsChanged) target.commitsChangeFirst = true;
  const redirect = commandWideRedirect(push ? "git" : "gh", words, state);
  return redirect ? { cwd: target.cwd, absoluteCwd: false, unattributed: redirect } : target;
}
function applySubshellBoundary(segment, state, stack) {
  if (segment.subshell === "open") {
    stack.push({ cwd: state.cwd, fromCommand: state.cwdFromCommand });
    return true;
  }
  if (segment.subshell !== "close") return false;
  const restored = stack.pop();
  if (restored) {
    state.cwd = restored.cwd;
    state.cwdFromCommand = restored.fromCommand;
  }
  return true;
}
function scanSegments(segments, state) {
  const stack = [];
  for (const segment of segments) {
    if (applySubshellBoundary(segment, state, stack)) continue;
    if (segment.words.length > 0 || segment.nested) {
      endHoldAtBranch(segment, state);
      openLoops(segment, state);
      scanSegment(segment, state);
      endSegment(segment, state);
    }
  }
}
function endSegment(segment, state) {
  state.compoundDepth = Math.max(
    0,
    state.compoundDepth + compoundDelta(segment.words)
  );
  state.loops = state.loops.filter((loop) => loop.depth <= state.compoundDepth);
  const hold = state.holdDepth;
  if (hold !== null && state.compoundDepth < hold) clearDirectory(state);
  const { after } = segment;
  if (after === void 0) return;
  if (hold !== null && CASE_BRANCH_ENDS.has(after)) clearDirectory(state);
  if (state.chainCwd && after !== "&&") clearDirectory(state);
  if (after === "||") state.listHadOr = true;
  else if (!CONTINUES_LIST.has(after)) state.listHadOr = false;
  state.before = after;
}
function clearDirectory(state) {
  state.cwd = null;
  state.cwdFromCommand = false;
  state.chainCwd = false;
  state.holdDepth = null;
}
function endHoldAtBranch(segment, state) {
  if (state.holdDepth !== state.compoundDepth) return;
  const leading = leadingReservedWords(segment.words);
  if (leading.includes("else") || leading.includes("elif")) {
    clearDirectory(state);
  }
}
var LOOP_OPENERS = /* @__PURE__ */ new Set([
  "while",
  "until",
  "for",
  "select"
]);
function openLoops(segment, state) {
  let depth = state.compoundDepth;
  for (const word of leadingReservedWords(segment.words)) {
    if (COMPOUND_OPENERS.has(word)) depth++;
    if (COMPOUND_CLOSERS.has(word)) depth--;
    if (LOOP_OPENERS.has(word)) {
      state.loops.push({ depth, firstTarget: state.targets.length });
    }
  }
}
var LOOP_REASON = "a loop changes directory, so a later pass may run the command from another directory";
function leaveLoopDirectory(state) {
  const [outermost] = state.loops;
  if (!outermost) return;
  for (let index = outermost.firstTarget; index < state.targets.length; index++) {
    const target = state.targets[index];
    if (!target.unattributed && !namesItsRepository(target)) {
      state.targets[index] = { ...target, unattributed: LOOP_REASON };
    }
  }
  clearDirectory(state);
}
function namesItsRepository(target) {
  if (!target.repository) return false;
  return parseGitRemote(target.repository) !== null || target.explicitGhRepository === true;
}
var CONTINUES_LIST = /* @__PURE__ */ new Set(["&&", "|", "|&", "("]);
var COMPOUND_OPENERS = /* @__PURE__ */ new Set([
  "if",
  "while",
  "until",
  "for",
  "case",
  "select",
  "{"
]);
var COMPOUND_CLOSERS = /* @__PURE__ */ new Set([
  "fi",
  "done",
  "esac",
  "}"
]);
var LEADING_RESERVED = /* @__PURE__ */ new Set([
  "then",
  "do",
  "else",
  "elif",
  "!",
  "time",
  "-p",
  "coproc"
]);
function leadingReservedWords(words) {
  const leading = [];
  for (const word of words) {
    const reserved = COMPOUND_OPENERS.has(word) || COMPOUND_CLOSERS.has(word) || LEADING_RESERVED.has(word);
    if (!reserved) break;
    leading.push(word);
  }
  return leading;
}
function compoundDelta(words) {
  let delta = 0;
  for (const word of leadingReservedWords(words)) {
    if (COMPOUND_OPENERS.has(word)) delta++;
    if (COMPOUND_CLOSERS.has(word)) delta--;
  }
  return delta;
}
function applyDirectory(segment, directory, state) {
  const leading = leadingReservedWords(segment.words);
  const detached = segment.pipeline || segment.after === "&" || leading.includes("coproc") || state.definesFunction || state.listHadOr;
  if (detached || directory.cwd === null) {
    clearDirectory(state);
    return;
  }
  state.cwdFromCommand = directory.absolute || state.cwdFromCommand;
  state.cwd = directory.cwd;
  const depth = state.compoundDepth + leading.filter((word) => COMPOUND_OPENERS.has(word)).length;
  if (state.before === "&&") state.chainCwd = true;
  else state.holdDepth = depth > 0 ? depth : null;
}
function scanSegment(segment, state) {
  const { words } = segment;
  const commitsChangedBefore = state.commitsChanged;
  const target = segmentTarget(words, state);
  if (target) state.targets.push(target);
  state.configChanged = gitConfigWriteReason(words) ?? state.configChanged;
  const git = parseGitCommand(words);
  if (git) {
    const moved = applyChdirs(git.chdirs, state.cwd, state.directoryWork);
    if (git.subcommand === "commit") {
      state.commitCwd = git.redirected || state.commitCwd !== void 0 && state.commitCwd !== moved.cwd ? null : moved.cwd;
    }
    if (moved.cwd !== null) state.fallbackCwd = moved.cwd;
    if (changesCommitsInGitCommand(git)) markCommitsChanged(state);
  }
  if (segment.nested) scanNested(segment, state);
  if (target?.pushArgs && state.commitsChanged && !commitsChangedBefore) {
    target.commitsChangeFirst = true;
  }
  const directory = applyDirectoryChange(
    words,
    state.cwd,
    state.cdpath,
    state.directoryWork
  );
  if (directory) applyDirectory(segment, directory, state);
  if (directory && state.loops.length > 0) leaveLoopDirectory(state);
}
function scanNested(segment, state) {
  const saved = { cwd: state.cwd, fromCommand: state.cwdFromCommand };
  const outer = {
    before: state.before,
    listHadOr: state.listHadOr,
    chainCwd: state.chainCwd,
    holdDepth: state.holdDepth,
    compoundDepth: state.compoundDepth,
    loops: state.loops
  };
  Object.assign(state, {
    before: void 0,
    listHadOr: false,
    chainCwd: false,
    holdDepth: null,
    compoundDepth: 0,
    loops: []
  });
  scanSegments(segment.nested ?? [], state);
  Object.assign(state, outer);
  const runtime = segment.words.some((word) => /[$`]/.test(word));
  if (segment.inline && (state.cwd !== saved.cwd || runtime)) {
    if (state.loops.length > 0) leaveLoopDirectory(state);
    state.cwd = null;
    state.cwdFromCommand = false;
    return;
  }
  state.cwd = saved.cwd;
  state.cwdFromCommand = saved.fromCommand;
}
var UNMATCHED_MUTATION = "Spellguard found a push or pull request in the command but could not tell which repository it writes to";
var TOO_MANY_LOOKUPS = "it pushes to more repositories than Spellguard checks in one command";
var UNREADABLE_REASONS = {
  syntax: "the command could not be parsed as a shell command (an unterminated quote or substitution)",
  "too-deep": "it nests shells, eval or command substitutions more than three levels deep, which Spellguard does not follow"
};
function scanCommand(command, sessionCwd) {
  const tokenized = tokenizeShellCommandDetailed(command);
  if (tokenized.failure) {
    return {
      targets: [],
      fallbackCwd: sessionCwd,
      unattributed: UNREADABLE_REASONS[tokenized.failure]
    };
  }
  const { segments } = tokenized;
  const assigned = assignedNames(segments);
  const functions = definesFunction(segments);
  const state = {
    targets: [],
    // A function's body runs where it is called, so where any part of the
    // command runs is not known from the text.
    cwd: functions ? null : sessionCwd,
    cwdFromCommand: false,
    fallbackCwd: sessionCwd,
    assigned,
    commitsChanged: false,
    chainCwd: false,
    holdDepth: null,
    listHadOr: false,
    compoundDepth: 0,
    loops: [],
    cdpath: assigned.has("CDPATH") || Boolean(process.env.CDPATH),
    definesFunction: functions,
    directoryWork: { left: DIRECTORY_WORK_BUDGET }
  };
  scanSegments(segments, state);
  return {
    targets: state.targets,
    fallbackCwd: state.fallbackCwd,
    commitCwd: state.commitCwd,
    unattributed: unresolvedMutationReason(segments, command) ?? void 0
  };
}
function commitWorktree(command, cwd) {
  const scan = scanCommand(command, cwd);
  return scan.commitCwd ?? null;
}
function noTargetAttribution(args, exec, fallbackCwd) {
  const command = args.join(" ");
  if (detectGitOps(command).has("push") || detectGhPrCreate(command)) {
    return { targets: { state: "unattributed", reason: UNMATCHED_MUTATION } };
  }
  return {
    targets: { state: "no-mutation" },
    remoteUrl: remoteUrlForCwd(gitLookups(exec), fallbackCwd)
  };
}
var COMMIT_CHANGING_SUBCOMMANDS = /* @__PURE__ */ new Set([
  "am",
  "checkout",
  "cherry-pick",
  "commit",
  "commit-tree",
  "fast-import",
  "filter-branch",
  "merge",
  "pull",
  "rebase",
  "reset",
  "revert",
  "switch",
  "symbolic-ref",
  "update-ref"
]);
var NAMING_SUBCOMMANDS = /* @__PURE__ */ new Set(["branch", "tag"]);
function changesCommitsInGitCommand(git) {
  if (!git.subcommand || git.subcommand === "push") return false;
  return COMMIT_CHANGING_SUBCOMMANDS.has(git.subcommand) || NAMING_SUBCOMMANDS.has(git.subcommand) && git.args.some((arg) => !arg.startsWith("-"));
}
function markCommitsChanged(state) {
  state.commitsChanged = true;
  const [outermost] = state.loops;
  if (!outermost) return;
  for (let index = outermost.firstTarget; index < state.targets.length; index++) {
    const target = state.targets[index];
    if (target.pushArgs) target.commitsChangeFirst = true;
  }
}
function attributeCommandGithubTargets(toolName, args, cwd, exec) {
  if (!isShellCommandTool(toolName) || args.length === 0) {
    return { targets: { state: "no-mutation" } };
  }
  const scanned = scanCommand(args.join(" "), cwd);
  if (scanned.unattributed) {
    return { targets: { state: "unattributed", reason: scanned.unattributed } };
  }
  if (scanned.targets.length === 0) {
    return noTargetAttribution(args, exec, scanned.fallbackCwd);
  }
  const git = gitLookups(exec);
  const remoteUrls = [];
  const pushes = [];
  const seen = /* @__PURE__ */ new Set();
  for (const target of scanned.targets) {
    if (target.unattributed) {
      return {
        targets: { state: "unattributed", reason: target.unattributed }
      };
    }
    const url = target.repository ? repositoryToUrl(git, target.cwd, {
      repository: target.repository,
      explicitGhRepository: target.explicitGhRepository
    }) : target.cwd === null ? void 0 : remoteUrlForCwd(git, target.cwd);
    if (!url) {
      return {
        targets: {
          state: "unattributed",
          reason: git.refused ? TOO_MANY_LOOKUPS : target.cwd === null ? "the directory the GitHub command runs in could not be determined from the command text" : `no push remote could be resolved for ${target.repository ? `"${target.repository}" in ` : ""}${target.cwd}`
        }
      };
    }
    if (!seen.has(url)) {
      seen.add(url);
      remoteUrls.push(url);
    }
    if (target.pushArgs) {
      const unscannable = target.cwd === null ? "directory_unknown" : target.commitsChangeFirst ? "commits_change_first" : void 0;
      pushes.push({
        cwd: target.cwd,
        args: target.pushArgs,
        remoteUrl: url,
        ...unscannable ? { unscannable } : {}
      });
    }
  }
  return {
    targets: { state: "resolved", remoteUrls },
    remoteUrl: remoteUrls[0],
    pushes
  };
}
function commandMutatesGithub(args) {
  const command = args.join(" ");
  return detectGitOps(command).has("push") || detectGhPrCreate(command);
}
function hasExplicitGithubMutationTarget(args, cwd) {
  const scanned = scanCommand(args.join(" "), cwd);
  if (scanned.unattributed || scanned.targets.length === 0) return false;
  return scanned.targets.every((target) => {
    if (target.unattributed) return false;
    if (target.absoluteCwd) return true;
    if (!target.repository) return false;
    if (parseGitRemote(target.repository)) return true;
    return target.explicitGhRepository === true && /^[^/\s]+\/[^/\s]+$/.test(target.repository);
  });
}

// ../coding-agent-core/src/lib/observation-emitter.ts
import { randomUUID } from "node:crypto";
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
    event_uuid: input.eventUuid ?? randomUUID(),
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

// ../coding-agent-core/src/lib/observation-pipeline.ts
import { homedir as homedir4 } from "node:os";
import { join as join10 } from "node:path";

// ../coding-agent-core/src/lib/observation-scope.ts
import { existsSync as existsSync2, readFileSync as readFileSync7 } from "node:fs";

// ../../node_modules/js-yaml/dist/js-yaml.mjs
function getDefaultExportFromCjs(x) {
  return x && x.__esModule && Object.prototype.hasOwnProperty.call(x, "default") ? x["default"] : x;
}
var jsYaml = {};
var loader = {};
var common = {};
var hasRequiredCommon;
function requireCommon() {
  if (hasRequiredCommon) return common;
  hasRequiredCommon = 1;
  function isNothing(subject) {
    return typeof subject === "undefined" || subject === null;
  }
  function isObject(subject) {
    return typeof subject === "object" && subject !== null;
  }
  function toArray(sequence) {
    if (Array.isArray(sequence)) return sequence;
    else if (isNothing(sequence)) return [];
    return [sequence];
  }
  function extend(target, source) {
    if (source) {
      const sourceKeys = Object.keys(source);
      for (let index = 0, length = sourceKeys.length; index < length; index += 1) {
        const key = sourceKeys[index];
        target[key] = source[key];
      }
    }
    return target;
  }
  function repeat(string, count) {
    let result = "";
    for (let cycle = 0; cycle < count; cycle += 1) {
      result += string;
    }
    return result;
  }
  function isNegativeZero(number) {
    return number === 0 && Number.NEGATIVE_INFINITY === 1 / number;
  }
  common.isNothing = isNothing;
  common.isObject = isObject;
  common.toArray = toArray;
  common.repeat = repeat;
  common.isNegativeZero = isNegativeZero;
  common.extend = extend;
  return common;
}
var exception;
var hasRequiredException;
function requireException() {
  if (hasRequiredException) return exception;
  hasRequiredException = 1;
  function formatError(exception2, compact) {
    let where = "";
    const message = exception2.reason || "(unknown reason)";
    if (!exception2.mark) return message;
    if (exception2.mark.name) {
      where += 'in "' + exception2.mark.name + '" ';
    }
    where += "(" + (exception2.mark.line + 1) + ":" + (exception2.mark.column + 1) + ")";
    if (!compact && exception2.mark.snippet) {
      where += "\n\n" + exception2.mark.snippet;
    }
    return message + " " + where;
  }
  function YAMLException2(reason, mark) {
    Error.call(this);
    this.name = "YAMLException";
    this.reason = reason;
    this.mark = mark;
    this.message = formatError(this, false);
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    } else {
      this.stack = new Error().stack || "";
    }
  }
  YAMLException2.prototype = Object.create(Error.prototype);
  YAMLException2.prototype.constructor = YAMLException2;
  YAMLException2.prototype.toString = function toString(compact) {
    return this.name + ": " + formatError(this, compact);
  };
  exception = YAMLException2;
  return exception;
}
var snippet;
var hasRequiredSnippet;
function requireSnippet() {
  if (hasRequiredSnippet) return snippet;
  hasRequiredSnippet = 1;
  const common2 = requireCommon();
  function getLine(buffer, lineStart, lineEnd, position, maxLineLength) {
    let head = "";
    let tail = "";
    const maxHalfLength = Math.floor(maxLineLength / 2) - 1;
    if (position - lineStart > maxHalfLength) {
      head = " ... ";
      lineStart = position - maxHalfLength + head.length;
    }
    if (lineEnd - position > maxHalfLength) {
      tail = " ...";
      lineEnd = position + maxHalfLength - tail.length;
    }
    return {
      str: head + buffer.slice(lineStart, lineEnd).replace(/\t/g, "\u2192") + tail,
      pos: position - lineStart + head.length
      // relative position
    };
  }
  function padStart(string, max) {
    return common2.repeat(" ", max - string.length) + string;
  }
  function makeSnippet(mark, options) {
    options = Object.create(options || null);
    if (!mark.buffer) return null;
    if (!options.maxLength) options.maxLength = 79;
    if (typeof options.indent !== "number") options.indent = 1;
    if (typeof options.linesBefore !== "number") options.linesBefore = 3;
    if (typeof options.linesAfter !== "number") options.linesAfter = 2;
    const re = /\r?\n|\r|\0/g;
    const lineStarts = [0];
    const lineEnds = [];
    let match;
    let foundLineNo = -1;
    while (match = re.exec(mark.buffer)) {
      lineEnds.push(match.index);
      lineStarts.push(match.index + match[0].length);
      if (mark.position <= match.index && foundLineNo < 0) {
        foundLineNo = lineStarts.length - 2;
      }
    }
    if (foundLineNo < 0) foundLineNo = lineStarts.length - 1;
    let result = "";
    const lineNoLength = Math.min(mark.line + options.linesAfter, lineEnds.length).toString().length;
    const maxLineLength = options.maxLength - (options.indent + lineNoLength + 3);
    for (let i = 1; i <= options.linesBefore; i++) {
      if (foundLineNo - i < 0) break;
      const line2 = getLine(
        mark.buffer,
        lineStarts[foundLineNo - i],
        lineEnds[foundLineNo - i],
        mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo - i]),
        maxLineLength
      );
      result = common2.repeat(" ", options.indent) + padStart((mark.line - i + 1).toString(), lineNoLength) + " | " + line2.str + "\n" + result;
    }
    const line = getLine(mark.buffer, lineStarts[foundLineNo], lineEnds[foundLineNo], mark.position, maxLineLength);
    result += common2.repeat(" ", options.indent) + padStart((mark.line + 1).toString(), lineNoLength) + " | " + line.str + "\n";
    result += common2.repeat("-", options.indent + lineNoLength + 3 + line.pos) + "^\n";
    for (let i = 1; i <= options.linesAfter; i++) {
      if (foundLineNo + i >= lineEnds.length) break;
      const line2 = getLine(
        mark.buffer,
        lineStarts[foundLineNo + i],
        lineEnds[foundLineNo + i],
        mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo + i]),
        maxLineLength
      );
      result += common2.repeat(" ", options.indent) + padStart((mark.line + i + 1).toString(), lineNoLength) + " | " + line2.str + "\n";
    }
    return result.replace(/\n$/, "");
  }
  snippet = makeSnippet;
  return snippet;
}
var type;
var hasRequiredType;
function requireType() {
  if (hasRequiredType) return type;
  hasRequiredType = 1;
  const YAMLException2 = requireException();
  const TYPE_CONSTRUCTOR_OPTIONS = [
    "kind",
    "multi",
    "resolve",
    "construct",
    "instanceOf",
    "predicate",
    "represent",
    "representName",
    "defaultStyle",
    "styleAliases"
  ];
  const YAML_NODE_KINDS = [
    "scalar",
    "sequence",
    "mapping"
  ];
  function compileStyleAliases(map2) {
    const result = {};
    if (map2 !== null) {
      Object.keys(map2).forEach(function(style) {
        map2[style].forEach(function(alias) {
          result[String(alias)] = style;
        });
      });
    }
    return result;
  }
  function Type2(tag, options) {
    options = options || {};
    Object.keys(options).forEach(function(name) {
      if (TYPE_CONSTRUCTOR_OPTIONS.indexOf(name) === -1) {
        throw new YAMLException2('Unknown option "' + name + '" is met in definition of "' + tag + '" YAML type.');
      }
    });
    this.options = options;
    this.tag = tag;
    this.kind = options["kind"] || null;
    this.resolve = options["resolve"] || function() {
      return true;
    };
    this.construct = options["construct"] || function(data) {
      return data;
    };
    this.instanceOf = options["instanceOf"] || null;
    this.predicate = options["predicate"] || null;
    this.represent = options["represent"] || null;
    this.representName = options["representName"] || null;
    this.defaultStyle = options["defaultStyle"] || null;
    this.multi = options["multi"] || false;
    this.styleAliases = compileStyleAliases(options["styleAliases"] || null);
    if (YAML_NODE_KINDS.indexOf(this.kind) === -1) {
      throw new YAMLException2('Unknown kind "' + this.kind + '" is specified for "' + tag + '" YAML type.');
    }
  }
  type = Type2;
  return type;
}
var schema;
var hasRequiredSchema;
function requireSchema() {
  if (hasRequiredSchema) return schema;
  hasRequiredSchema = 1;
  const YAMLException2 = requireException();
  const Type2 = requireType();
  function compileList(schema2, name) {
    const result = [];
    schema2[name].forEach(function(currentType) {
      let newIndex = result.length;
      result.forEach(function(previousType, previousIndex) {
        if (previousType.tag === currentType.tag && previousType.kind === currentType.kind && previousType.multi === currentType.multi) {
          newIndex = previousIndex;
        }
      });
      result[newIndex] = currentType;
    });
    return result;
  }
  function compileMap() {
    const result = {
      scalar: {},
      sequence: {},
      mapping: {},
      fallback: {},
      multi: {
        scalar: [],
        sequence: [],
        mapping: [],
        fallback: []
      }
    };
    function collectType(type2) {
      if (type2.multi) {
        result.multi[type2.kind].push(type2);
        result.multi["fallback"].push(type2);
      } else {
        result[type2.kind][type2.tag] = result["fallback"][type2.tag] = type2;
      }
    }
    for (let index = 0, length = arguments.length; index < length; index += 1) {
      arguments[index].forEach(collectType);
    }
    return result;
  }
  function Schema2(definition) {
    return this.extend(definition);
  }
  Schema2.prototype.extend = function extend(definition) {
    let implicit = [];
    let explicit = [];
    if (definition instanceof Type2) {
      explicit.push(definition);
    } else if (Array.isArray(definition)) {
      explicit = explicit.concat(definition);
    } else if (definition && (Array.isArray(definition.implicit) || Array.isArray(definition.explicit))) {
      if (definition.implicit) implicit = implicit.concat(definition.implicit);
      if (definition.explicit) explicit = explicit.concat(definition.explicit);
    } else {
      throw new YAMLException2("Schema.extend argument should be a Type, [ Type ], or a schema definition ({ implicit: [...], explicit: [...] })");
    }
    implicit.forEach(function(type2) {
      if (!(type2 instanceof Type2)) {
        throw new YAMLException2("Specified list of YAML types (or a single Type object) contains a non-Type object.");
      }
      if (type2.loadKind && type2.loadKind !== "scalar") {
        throw new YAMLException2("There is a non-scalar type in the implicit list of a schema. Implicit resolving of such types is not supported.");
      }
      if (type2.multi) {
        throw new YAMLException2("There is a multi type in the implicit list of a schema. Multi tags can only be listed as explicit.");
      }
    });
    explicit.forEach(function(type2) {
      if (!(type2 instanceof Type2)) {
        throw new YAMLException2("Specified list of YAML types (or a single Type object) contains a non-Type object.");
      }
    });
    const result = Object.create(Schema2.prototype);
    result.implicit = (this.implicit || []).concat(implicit);
    result.explicit = (this.explicit || []).concat(explicit);
    result.compiledImplicit = compileList(result, "implicit");
    result.compiledExplicit = compileList(result, "explicit");
    result.compiledTypeMap = compileMap(result.compiledImplicit, result.compiledExplicit);
    return result;
  };
  schema = Schema2;
  return schema;
}
var str;
var hasRequiredStr;
function requireStr() {
  if (hasRequiredStr) return str;
  hasRequiredStr = 1;
  const Type2 = requireType();
  str = new Type2("tag:yaml.org,2002:str", {
    kind: "scalar",
    construct: function(data) {
      return data !== null ? data : "";
    }
  });
  return str;
}
var seq;
var hasRequiredSeq;
function requireSeq() {
  if (hasRequiredSeq) return seq;
  hasRequiredSeq = 1;
  const Type2 = requireType();
  seq = new Type2("tag:yaml.org,2002:seq", {
    kind: "sequence",
    construct: function(data) {
      return data !== null ? data : [];
    }
  });
  return seq;
}
var map;
var hasRequiredMap;
function requireMap() {
  if (hasRequiredMap) return map;
  hasRequiredMap = 1;
  const Type2 = requireType();
  map = new Type2("tag:yaml.org,2002:map", {
    kind: "mapping",
    construct: function(data) {
      return data !== null ? data : {};
    }
  });
  return map;
}
var failsafe;
var hasRequiredFailsafe;
function requireFailsafe() {
  if (hasRequiredFailsafe) return failsafe;
  hasRequiredFailsafe = 1;
  const Schema2 = requireSchema();
  failsafe = new Schema2({
    explicit: [
      requireStr(),
      requireSeq(),
      requireMap()
    ]
  });
  return failsafe;
}
var _null;
var hasRequired_null;
function require_null() {
  if (hasRequired_null) return _null;
  hasRequired_null = 1;
  const Type2 = requireType();
  function resolveYamlNull(data) {
    if (data === null) return true;
    const max = data.length;
    return max === 1 && data === "~" || max === 4 && (data === "null" || data === "Null" || data === "NULL");
  }
  function constructYamlNull() {
    return null;
  }
  function isNull(object) {
    return object === null;
  }
  _null = new Type2("tag:yaml.org,2002:null", {
    kind: "scalar",
    resolve: resolveYamlNull,
    construct: constructYamlNull,
    predicate: isNull,
    represent: {
      canonical: function() {
        return "~";
      },
      lowercase: function() {
        return "null";
      },
      uppercase: function() {
        return "NULL";
      },
      camelcase: function() {
        return "Null";
      },
      empty: function() {
        return "";
      }
    },
    defaultStyle: "lowercase"
  });
  return _null;
}
var bool;
var hasRequiredBool;
function requireBool() {
  if (hasRequiredBool) return bool;
  hasRequiredBool = 1;
  const Type2 = requireType();
  function resolveYamlBoolean(data) {
    if (data === null) return false;
    const max = data.length;
    return max === 4 && (data === "true" || data === "True" || data === "TRUE") || max === 5 && (data === "false" || data === "False" || data === "FALSE");
  }
  function constructYamlBoolean(data) {
    return data === "true" || data === "True" || data === "TRUE";
  }
  function isBoolean(object) {
    return Object.prototype.toString.call(object) === "[object Boolean]";
  }
  bool = new Type2("tag:yaml.org,2002:bool", {
    kind: "scalar",
    resolve: resolveYamlBoolean,
    construct: constructYamlBoolean,
    predicate: isBoolean,
    represent: {
      lowercase: function(object) {
        return object ? "true" : "false";
      },
      uppercase: function(object) {
        return object ? "TRUE" : "FALSE";
      },
      camelcase: function(object) {
        return object ? "True" : "False";
      }
    },
    defaultStyle: "lowercase"
  });
  return bool;
}
var int;
var hasRequiredInt;
function requireInt() {
  if (hasRequiredInt) return int;
  hasRequiredInt = 1;
  const common2 = requireCommon();
  const Type2 = requireType();
  function isHexCode(c) {
    return c >= 48 && c <= 57 || c >= 65 && c <= 70 || c >= 97 && c <= 102;
  }
  function isOctCode(c) {
    return c >= 48 && c <= 55;
  }
  function isDecCode(c) {
    return c >= 48 && c <= 57;
  }
  function resolveYamlInteger(data) {
    if (data === null) return false;
    const max = data.length;
    let index = 0;
    let hasDigits = false;
    if (!max) return false;
    let ch = data[index];
    if (ch === "-" || ch === "+") {
      ch = data[++index];
    }
    if (ch === "0") {
      if (index + 1 === max) return true;
      ch = data[++index];
      if (ch === "b") {
        index++;
        for (; index < max; index++) {
          ch = data[index];
          if (ch !== "0" && ch !== "1") return false;
          hasDigits = true;
        }
        return hasDigits && isFinite(parseYamlInteger(data));
      }
      if (ch === "x") {
        index++;
        for (; index < max; index++) {
          if (!isHexCode(data.charCodeAt(index))) return false;
          hasDigits = true;
        }
        return hasDigits && isFinite(parseYamlInteger(data));
      }
      if (ch === "o") {
        index++;
        for (; index < max; index++) {
          if (!isOctCode(data.charCodeAt(index))) return false;
          hasDigits = true;
        }
        return hasDigits && isFinite(parseYamlInteger(data));
      }
    }
    for (; index < max; index++) {
      if (!isDecCode(data.charCodeAt(index))) {
        return false;
      }
      hasDigits = true;
    }
    if (!hasDigits) return false;
    return isFinite(parseYamlInteger(data));
  }
  function parseYamlInteger(data) {
    let value = data;
    let sign2 = 1;
    let ch = value[0];
    if (ch === "-" || ch === "+") {
      if (ch === "-") sign2 = -1;
      value = value.slice(1);
      ch = value[0];
    }
    if (value === "0") return 0;
    if (ch === "0") {
      if (value[1] === "b") return sign2 * parseInt(value.slice(2), 2);
      if (value[1] === "x") return sign2 * parseInt(value.slice(2), 16);
      if (value[1] === "o") return sign2 * parseInt(value.slice(2), 8);
    }
    return sign2 * parseInt(value, 10);
  }
  function constructYamlInteger(data) {
    return parseYamlInteger(data);
  }
  function isInteger(object) {
    return Object.prototype.toString.call(object) === "[object Number]" && (object % 1 === 0 && !common2.isNegativeZero(object));
  }
  int = new Type2("tag:yaml.org,2002:int", {
    kind: "scalar",
    resolve: resolveYamlInteger,
    construct: constructYamlInteger,
    predicate: isInteger,
    represent: {
      binary: function(obj) {
        return obj >= 0 ? "0b" + obj.toString(2) : "-0b" + obj.toString(2).slice(1);
      },
      octal: function(obj) {
        return obj >= 0 ? "0o" + obj.toString(8) : "-0o" + obj.toString(8).slice(1);
      },
      decimal: function(obj) {
        return obj.toString(10);
      },
      hexadecimal: function(obj) {
        return obj >= 0 ? "0x" + obj.toString(16).toUpperCase() : "-0x" + obj.toString(16).toUpperCase().slice(1);
      }
    },
    defaultStyle: "decimal",
    styleAliases: {
      binary: [2, "bin"],
      octal: [8, "oct"],
      decimal: [10, "dec"],
      hexadecimal: [16, "hex"]
    }
  });
  return int;
}
var float;
var hasRequiredFloat;
function requireFloat() {
  if (hasRequiredFloat) return float;
  hasRequiredFloat = 1;
  const common2 = requireCommon();
  const Type2 = requireType();
  const YAML_FLOAT_PATTERN = new RegExp(
    // 2.5e4, 2.5 and integers
    "^(?:[-+]?(?:[0-9]+)(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$"
  );
  const YAML_FLOAT_SPECIAL_PATTERN = new RegExp(
    "^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$"
  );
  function resolveYamlFloat(data) {
    if (data === null) return false;
    if (!YAML_FLOAT_PATTERN.test(data)) {
      return false;
    }
    if (isFinite(parseFloat(data, 10))) {
      return true;
    }
    return YAML_FLOAT_SPECIAL_PATTERN.test(data);
  }
  function constructYamlFloat(data) {
    let value = data.toLowerCase();
    const sign2 = value[0] === "-" ? -1 : 1;
    if ("+-".indexOf(value[0]) >= 0) {
      value = value.slice(1);
    }
    if (value === ".inf") {
      return sign2 === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    } else if (value === ".nan") {
      return NaN;
    }
    return sign2 * parseFloat(value, 10);
  }
  const SCIENTIFIC_WITHOUT_DOT = /^[-+]?[0-9]+e/;
  function representYamlFloat(object, style) {
    if (isNaN(object)) {
      switch (style) {
        case "lowercase":
          return ".nan";
        case "uppercase":
          return ".NAN";
        case "camelcase":
          return ".NaN";
      }
    } else if (Number.POSITIVE_INFINITY === object) {
      switch (style) {
        case "lowercase":
          return ".inf";
        case "uppercase":
          return ".INF";
        case "camelcase":
          return ".Inf";
      }
    } else if (Number.NEGATIVE_INFINITY === object) {
      switch (style) {
        case "lowercase":
          return "-.inf";
        case "uppercase":
          return "-.INF";
        case "camelcase":
          return "-.Inf";
      }
    } else if (common2.isNegativeZero(object)) {
      return "-0.0";
    }
    const res = object.toString(10);
    return SCIENTIFIC_WITHOUT_DOT.test(res) ? res.replace("e", ".e") : res;
  }
  function isFloat(object) {
    return Object.prototype.toString.call(object) === "[object Number]" && (object % 1 !== 0 || common2.isNegativeZero(object));
  }
  float = new Type2("tag:yaml.org,2002:float", {
    kind: "scalar",
    resolve: resolveYamlFloat,
    construct: constructYamlFloat,
    predicate: isFloat,
    represent: representYamlFloat,
    defaultStyle: "lowercase"
  });
  return float;
}
var json;
var hasRequiredJson;
function requireJson() {
  if (hasRequiredJson) return json;
  hasRequiredJson = 1;
  json = requireFailsafe().extend({
    implicit: [
      require_null(),
      requireBool(),
      requireInt(),
      requireFloat()
    ]
  });
  return json;
}
var core;
var hasRequiredCore;
function requireCore() {
  if (hasRequiredCore) return core;
  hasRequiredCore = 1;
  core = requireJson();
  return core;
}
var timestamp;
var hasRequiredTimestamp;
function requireTimestamp() {
  if (hasRequiredTimestamp) return timestamp;
  hasRequiredTimestamp = 1;
  const Type2 = requireType();
  const YAML_DATE_REGEXP = new RegExp(
    "^([0-9][0-9][0-9][0-9])-([0-9][0-9])-([0-9][0-9])$"
  );
  const YAML_TIMESTAMP_REGEXP = new RegExp(
    "^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:[Tt]|[ \\t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\\.([0-9]*))?(?:[ \\t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?$"
  );
  function resolveYamlTimestamp(data) {
    if (data === null) return false;
    if (YAML_DATE_REGEXP.exec(data) !== null) return true;
    if (YAML_TIMESTAMP_REGEXP.exec(data) !== null) return true;
    return false;
  }
  function constructYamlTimestamp(data) {
    let fraction = 0;
    let delta = null;
    let match = YAML_DATE_REGEXP.exec(data);
    if (match === null) match = YAML_TIMESTAMP_REGEXP.exec(data);
    if (match === null) throw new Error("Date resolve error");
    const year = +match[1];
    const month = +match[2] - 1;
    const day = +match[3];
    if (!match[4]) {
      return new Date(Date.UTC(year, month, day));
    }
    const hour = +match[4];
    const minute = +match[5];
    const second = +match[6];
    if (match[7]) {
      fraction = match[7].slice(0, 3);
      while (fraction.length < 3) {
        fraction += "0";
      }
      fraction = +fraction;
    }
    if (match[9]) {
      const tzHour = +match[10];
      const tzMinute = +(match[11] || 0);
      delta = (tzHour * 60 + tzMinute) * 6e4;
      if (match[9] === "-") delta = -delta;
    }
    const date = new Date(Date.UTC(year, month, day, hour, minute, second, fraction));
    if (delta) date.setTime(date.getTime() - delta);
    return date;
  }
  function representYamlTimestamp(object) {
    return object.toISOString();
  }
  timestamp = new Type2("tag:yaml.org,2002:timestamp", {
    kind: "scalar",
    resolve: resolveYamlTimestamp,
    construct: constructYamlTimestamp,
    instanceOf: Date,
    represent: representYamlTimestamp
  });
  return timestamp;
}
var merge;
var hasRequiredMerge;
function requireMerge() {
  if (hasRequiredMerge) return merge;
  hasRequiredMerge = 1;
  const Type2 = requireType();
  function resolveYamlMerge(data) {
    return data === "<<" || data === null;
  }
  merge = new Type2("tag:yaml.org,2002:merge", {
    kind: "scalar",
    resolve: resolveYamlMerge
  });
  return merge;
}
var binary;
var hasRequiredBinary;
function requireBinary() {
  if (hasRequiredBinary) return binary;
  hasRequiredBinary = 1;
  const Type2 = requireType();
  const BASE64_MAP = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=\n\r";
  function resolveYamlBinary(data) {
    if (data === null) return false;
    let bitlen = 0;
    const max = data.length;
    const map2 = BASE64_MAP;
    for (let idx = 0; idx < max; idx++) {
      const code = map2.indexOf(data.charAt(idx));
      if (code > 64) continue;
      if (code < 0) return false;
      bitlen += 6;
    }
    return bitlen % 8 === 0;
  }
  function constructYamlBinary(data) {
    const input = data.replace(/[\r\n=]/g, "");
    const max = input.length;
    const map2 = BASE64_MAP;
    let bits = 0;
    const result = [];
    for (let idx = 0; idx < max; idx++) {
      if (idx % 4 === 0 && idx) {
        result.push(bits >> 16 & 255);
        result.push(bits >> 8 & 255);
        result.push(bits & 255);
      }
      bits = bits << 6 | map2.indexOf(input.charAt(idx));
    }
    const tailbits = max % 4 * 6;
    if (tailbits === 0) {
      result.push(bits >> 16 & 255);
      result.push(bits >> 8 & 255);
      result.push(bits & 255);
    } else if (tailbits === 18) {
      result.push(bits >> 10 & 255);
      result.push(bits >> 2 & 255);
    } else if (tailbits === 12) {
      result.push(bits >> 4 & 255);
    }
    return new Uint8Array(result);
  }
  function representYamlBinary(object) {
    let result = "";
    let bits = 0;
    const max = object.length;
    const map2 = BASE64_MAP;
    for (let idx = 0; idx < max; idx++) {
      if (idx % 3 === 0 && idx) {
        result += map2[bits >> 18 & 63];
        result += map2[bits >> 12 & 63];
        result += map2[bits >> 6 & 63];
        result += map2[bits & 63];
      }
      bits = (bits << 8) + object[idx];
    }
    const tail = max % 3;
    if (tail === 0) {
      result += map2[bits >> 18 & 63];
      result += map2[bits >> 12 & 63];
      result += map2[bits >> 6 & 63];
      result += map2[bits & 63];
    } else if (tail === 2) {
      result += map2[bits >> 10 & 63];
      result += map2[bits >> 4 & 63];
      result += map2[bits << 2 & 63];
      result += map2[64];
    } else if (tail === 1) {
      result += map2[bits >> 2 & 63];
      result += map2[bits << 4 & 63];
      result += map2[64];
      result += map2[64];
    }
    return result;
  }
  function isBinary2(obj) {
    return Object.prototype.toString.call(obj) === "[object Uint8Array]";
  }
  binary = new Type2("tag:yaml.org,2002:binary", {
    kind: "scalar",
    resolve: resolveYamlBinary,
    construct: constructYamlBinary,
    predicate: isBinary2,
    represent: representYamlBinary
  });
  return binary;
}
var omap;
var hasRequiredOmap;
function requireOmap() {
  if (hasRequiredOmap) return omap;
  hasRequiredOmap = 1;
  const Type2 = requireType();
  const _hasOwnProperty = Object.prototype.hasOwnProperty;
  const _toString = Object.prototype.toString;
  function resolveYamlOmap(data) {
    if (data === null) return true;
    const objectKeys = {};
    const object = data;
    for (let index = 0, length = object.length; index < length; index += 1) {
      const pair = object[index];
      let pairHasKey = false;
      if (_toString.call(pair) !== "[object Object]") return false;
      let pairKey;
      for (pairKey in pair) {
        if (_hasOwnProperty.call(pair, pairKey)) {
          if (!pairHasKey) pairHasKey = true;
          else return false;
        }
      }
      if (!pairHasKey) return false;
      if (_hasOwnProperty.call(objectKeys, pairKey)) return false;
      Object.defineProperty(objectKeys, pairKey, { value: true });
    }
    return true;
  }
  function constructYamlOmap(data) {
    return data !== null ? data : [];
  }
  omap = new Type2("tag:yaml.org,2002:omap", {
    kind: "sequence",
    resolve: resolveYamlOmap,
    construct: constructYamlOmap
  });
  return omap;
}
var pairs;
var hasRequiredPairs;
function requirePairs() {
  if (hasRequiredPairs) return pairs;
  hasRequiredPairs = 1;
  const Type2 = requireType();
  const _toString = Object.prototype.toString;
  function resolveYamlPairs(data) {
    if (data === null) return true;
    const object = data;
    const result = new Array(object.length);
    for (let index = 0, length = object.length; index < length; index += 1) {
      const pair = object[index];
      if (_toString.call(pair) !== "[object Object]") return false;
      const keys = Object.keys(pair);
      if (keys.length !== 1) return false;
      result[index] = [keys[0], pair[keys[0]]];
    }
    return true;
  }
  function constructYamlPairs(data) {
    if (data === null) return [];
    const object = data;
    const result = new Array(object.length);
    for (let index = 0, length = object.length; index < length; index += 1) {
      const pair = object[index];
      const keys = Object.keys(pair);
      result[index] = [keys[0], pair[keys[0]]];
    }
    return result;
  }
  pairs = new Type2("tag:yaml.org,2002:pairs", {
    kind: "sequence",
    resolve: resolveYamlPairs,
    construct: constructYamlPairs
  });
  return pairs;
}
var set;
var hasRequiredSet;
function requireSet() {
  if (hasRequiredSet) return set;
  hasRequiredSet = 1;
  const Type2 = requireType();
  const _hasOwnProperty = Object.prototype.hasOwnProperty;
  function resolveYamlSet(data) {
    if (data === null) return true;
    const object = data;
    for (const key in object) {
      if (_hasOwnProperty.call(object, key)) {
        if (object[key] !== null) return false;
      }
    }
    return true;
  }
  function constructYamlSet(data) {
    return data !== null ? data : {};
  }
  set = new Type2("tag:yaml.org,2002:set", {
    kind: "mapping",
    resolve: resolveYamlSet,
    construct: constructYamlSet
  });
  return set;
}
var _default;
var hasRequired_default;
function require_default() {
  if (hasRequired_default) return _default;
  hasRequired_default = 1;
  _default = requireCore().extend({
    implicit: [
      requireTimestamp(),
      requireMerge()
    ],
    explicit: [
      requireBinary(),
      requireOmap(),
      requirePairs(),
      requireSet()
    ]
  });
  return _default;
}
var hasRequiredLoader;
function requireLoader() {
  if (hasRequiredLoader) return loader;
  hasRequiredLoader = 1;
  const common2 = requireCommon();
  const YAMLException2 = requireException();
  const makeSnippet = requireSnippet();
  const DEFAULT_SCHEMA2 = require_default();
  const _hasOwnProperty = Object.prototype.hasOwnProperty;
  const CONTEXT_FLOW_IN = 1;
  const CONTEXT_FLOW_OUT = 2;
  const CONTEXT_BLOCK_IN = 3;
  const CONTEXT_BLOCK_OUT = 4;
  const CHOMPING_CLIP = 1;
  const CHOMPING_STRIP = 2;
  const CHOMPING_KEEP = 3;
  const PATTERN_NON_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;
  const PATTERN_NON_ASCII_LINE_BREAKS = /[\x85\u2028\u2029]/;
  const PATTERN_FLOW_INDICATORS = /[,\[\]{}]/;
  const PATTERN_TAG_HANDLE = /^(?:!|!!|![0-9A-Za-z-]+!)$/;
  const PATTERN_TAG_URI = /^(?:!|[^,\[\]{}])(?:%[0-9a-f]{2}|[0-9a-z\-#;/?:@&=+$,_.!~*'()\[\]])*$/i;
  function _class(obj) {
    return Object.prototype.toString.call(obj);
  }
  function isEol(c) {
    return c === 10 || c === 13;
  }
  function isWhiteSpace(c) {
    return c === 9 || c === 32;
  }
  function isWsOrEol(c) {
    return c === 9 || c === 32 || c === 10 || c === 13;
  }
  function isFlowIndicator(c) {
    return c === 44 || c === 91 || c === 93 || c === 123 || c === 125;
  }
  function fromHexCode(c) {
    if (c >= 48 && c <= 57) {
      return c - 48;
    }
    const lc = c | 32;
    if (lc >= 97 && lc <= 102) {
      return lc - 97 + 10;
    }
    return -1;
  }
  function escapedHexLen(c) {
    if (c === 120) {
      return 2;
    }
    if (c === 117) {
      return 4;
    }
    if (c === 85) {
      return 8;
    }
    return 0;
  }
  function fromDecimalCode(c) {
    if (c >= 48 && c <= 57) {
      return c - 48;
    }
    return -1;
  }
  function simpleEscapeSequence(c) {
    switch (c) {
      case 48:
        return "\0";
      case 97:
        return "\x07";
      case 98:
        return "\b";
      case 116:
        return "	";
      case 9:
        return "	";
      case 110:
        return "\n";
      case 118:
        return "\v";
      case 102:
        return "\f";
      case 114:
        return "\r";
      case 101:
        return "\x1B";
      case 32:
        return " ";
      case 34:
        return '"';
      case 47:
        return "/";
      case 92:
        return "\\";
      case 78:
        return "\x85";
      case 95:
        return "\xA0";
      case 76:
        return "\u2028";
      case 80:
        return "\u2029";
      default:
        return "";
    }
  }
  function charFromCodepoint(c) {
    if (c <= 65535) {
      return String.fromCharCode(c);
    }
    return String.fromCharCode(
      (c - 65536 >> 10) + 55296,
      (c - 65536 & 1023) + 56320
    );
  }
  function setProperty(object, key, value) {
    if (key === "__proto__") {
      Object.defineProperty(object, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value
      });
    } else {
      object[key] = value;
    }
  }
  const simpleEscapeCheck = new Array(256);
  const simpleEscapeMap = new Array(256);
  for (let i = 0; i < 256; i++) {
    simpleEscapeCheck[i] = simpleEscapeSequence(i) ? 1 : 0;
    simpleEscapeMap[i] = simpleEscapeSequence(i);
  }
  function State(input, options) {
    this.input = input;
    this.filename = options["filename"] || null;
    this.schema = options["schema"] || DEFAULT_SCHEMA2;
    this.onWarning = options["onWarning"] || null;
    this.legacy = options["legacy"] || false;
    this.json = options["json"] || false;
    this.listener = options["listener"] || null;
    this.maxDepth = typeof options["maxDepth"] === "number" ? options["maxDepth"] : 100;
    this.maxTotalMergeKeys = typeof options["maxTotalMergeKeys"] === "number" ? options["maxTotalMergeKeys"] : 1e4;
    this.implicitTypes = this.schema.compiledImplicit;
    this.typeMap = this.schema.compiledTypeMap;
    this.length = input.length;
    this.position = 0;
    this.line = 0;
    this.lineStart = 0;
    this.lineIndent = 0;
    this.depth = 0;
    this.totalMergeKeys = 0;
    this.firstTabInLine = -1;
    this.documents = [];
    this.anchorMapTransactions = [];
  }
  function generateError(state, message) {
    const mark = {
      name: state.filename,
      buffer: state.input.slice(0, -1),
      // omit trailing \0
      position: state.position,
      line: state.line,
      column: state.position - state.lineStart
    };
    mark.snippet = makeSnippet(mark);
    return new YAMLException2(message, mark);
  }
  function throwError(state, message) {
    throw generateError(state, message);
  }
  function throwWarning(state, message) {
    if (state.onWarning) {
      state.onWarning.call(null, generateError(state, message));
    }
  }
  function storeAnchor(state, name, value) {
    const transactions = state.anchorMapTransactions;
    if (transactions.length !== 0) {
      const transaction = transactions[transactions.length - 1];
      if (!_hasOwnProperty.call(transaction, name)) {
        transaction[name] = {
          existed: _hasOwnProperty.call(state.anchorMap, name),
          value: state.anchorMap[name]
        };
      }
    }
    state.anchorMap[name] = value;
  }
  function beginAnchorTransaction(state) {
    state.anchorMapTransactions.push(/* @__PURE__ */ Object.create(null));
  }
  function commitAnchorTransaction(state) {
    const transaction = state.anchorMapTransactions.pop();
    const transactions = state.anchorMapTransactions;
    if (transactions.length === 0) return;
    const parent = transactions[transactions.length - 1];
    const names = Object.keys(transaction);
    for (let index = 0, length = names.length; index < length; index += 1) {
      const name = names[index];
      if (!_hasOwnProperty.call(parent, name)) {
        parent[name] = transaction[name];
      }
    }
  }
  function rollbackAnchorTransaction(state) {
    const transaction = state.anchorMapTransactions.pop();
    const names = Object.keys(transaction);
    for (let index = names.length - 1; index >= 0; index -= 1) {
      const entry = transaction[names[index]];
      if (entry.existed) {
        state.anchorMap[names[index]] = entry.value;
      } else {
        delete state.anchorMap[names[index]];
      }
    }
  }
  function snapshotState(state) {
    return {
      position: state.position,
      line: state.line,
      lineStart: state.lineStart,
      lineIndent: state.lineIndent,
      firstTabInLine: state.firstTabInLine,
      tag: state.tag,
      anchor: state.anchor,
      kind: state.kind,
      result: state.result
    };
  }
  function restoreState(state, snapshot) {
    state.position = snapshot.position;
    state.line = snapshot.line;
    state.lineStart = snapshot.lineStart;
    state.lineIndent = snapshot.lineIndent;
    state.firstTabInLine = snapshot.firstTabInLine;
    state.tag = snapshot.tag;
    state.anchor = snapshot.anchor;
    state.kind = snapshot.kind;
    state.result = snapshot.result;
  }
  const directiveHandlers = {
    YAML: function handleYamlDirective(state, name, args) {
      if (state.version !== null) {
        throwError(state, "duplication of %YAML directive");
      }
      if (args.length !== 1) {
        throwError(state, "YAML directive accepts exactly one argument");
      }
      const match = /^([0-9]+)\.([0-9]+)$/.exec(args[0]);
      if (match === null) {
        throwError(state, "ill-formed argument of the YAML directive");
      }
      const major = parseInt(match[1], 10);
      const minor = parseInt(match[2], 10);
      if (major !== 1) {
        throwError(state, "unacceptable YAML version of the document");
      }
      state.version = args[0];
      state.checkLineBreaks = minor < 2;
      if (minor !== 1 && minor !== 2) {
        throwWarning(state, "unsupported YAML version of the document");
      }
    },
    TAG: function handleTagDirective(state, name, args) {
      let prefix;
      if (args.length !== 2) {
        throwError(state, "TAG directive accepts exactly two arguments");
      }
      const handle = args[0];
      prefix = args[1];
      if (!PATTERN_TAG_HANDLE.test(handle)) {
        throwError(state, "ill-formed tag handle (first argument) of the TAG directive");
      }
      if (_hasOwnProperty.call(state.tagMap, handle)) {
        throwError(state, 'there is a previously declared suffix for "' + handle + '" tag handle');
      }
      if (!PATTERN_TAG_URI.test(prefix)) {
        throwError(state, "ill-formed tag prefix (second argument) of the TAG directive");
      }
      try {
        prefix = decodeURIComponent(prefix);
      } catch (err) {
        throwError(state, "tag prefix is malformed: " + prefix);
      }
      state.tagMap[handle] = prefix;
    }
  };
  function captureSegment(state, start, end, checkJson) {
    if (start < end) {
      const _result = state.input.slice(start, end);
      if (checkJson) {
        for (let _position = 0, _length = _result.length; _position < _length; _position += 1) {
          const _character = _result.charCodeAt(_position);
          if (!(_character === 9 || _character >= 32 && _character <= 1114111)) {
            throwError(state, "expected valid JSON character");
          }
        }
      } else if (PATTERN_NON_PRINTABLE.test(_result)) {
        throwError(state, "the stream contains non-printable characters");
      }
      state.result += _result;
    }
  }
  function chargeMergeWork(state) {
    state.totalMergeKeys++;
    if (state.maxTotalMergeKeys !== -1 && state.totalMergeKeys > state.maxTotalMergeKeys) {
      throwError(state, "merge keys exceeded maxTotalMergeKeys (" + state.maxTotalMergeKeys + ")");
    }
  }
  function mergeMappings(state, destination, source, overridableKeys) {
    if (!common2.isObject(source)) {
      throwError(state, "cannot merge mappings; the provided source object is unacceptable");
    }
    chargeMergeWork(state);
    const sourceKeys = Object.keys(source);
    for (let index = 0, quantity = sourceKeys.length; index < quantity; index += 1) {
      const key = sourceKeys[index];
      chargeMergeWork(state);
      if (!_hasOwnProperty.call(destination, key)) {
        setProperty(destination, key, source[key]);
        overridableKeys[key] = true;
      }
    }
  }
  function storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, valueNode, startLine, startLineStart, startPos) {
    if (Array.isArray(keyNode)) {
      keyNode = Array.prototype.slice.call(keyNode);
      for (let index = 0, quantity = keyNode.length; index < quantity; index += 1) {
        if (Array.isArray(keyNode[index])) {
          throwError(state, "nested arrays are not supported inside keys");
        }
        if (typeof keyNode === "object" && _class(keyNode[index]) === "[object Object]") {
          keyNode[index] = "[object Object]";
        }
      }
    }
    if (typeof keyNode === "object" && _class(keyNode) === "[object Object]") {
      keyNode = "[object Object]";
    }
    keyNode = String(keyNode);
    if (_result === null) {
      _result = {};
    }
    if (keyTag === "tag:yaml.org,2002:merge") {
      if (Array.isArray(valueNode)) {
        if (valueNode.length > 100) {
          throwError(state, "abnormal merge sequence size");
        }
        for (let index = 0, quantity = valueNode.length; index < quantity; index += 1) {
          mergeMappings(state, _result, valueNode[index], overridableKeys);
        }
      } else {
        mergeMappings(state, _result, valueNode, overridableKeys);
      }
    } else {
      if (!state.json && !_hasOwnProperty.call(overridableKeys, keyNode) && _hasOwnProperty.call(_result, keyNode)) {
        state.line = startLine || state.line;
        state.lineStart = startLineStart || state.lineStart;
        state.position = startPos || state.position;
        throwError(state, "duplicated mapping key");
      }
      setProperty(_result, keyNode, valueNode);
      delete overridableKeys[keyNode];
    }
    return _result;
  }
  function readLineBreak(state) {
    const ch = state.input.charCodeAt(state.position);
    if (ch === 10) {
      state.position++;
    } else if (ch === 13) {
      state.position++;
      if (state.input.charCodeAt(state.position) === 10) {
        state.position++;
      }
    } else {
      throwError(state, "a line break is expected");
    }
    state.line += 1;
    state.lineStart = state.position;
    state.firstTabInLine = -1;
  }
  function skipSeparationSpace(state, allowComments, checkIndent) {
    let lineBreaks = 0;
    let ch = state.input.charCodeAt(state.position);
    while (ch !== 0) {
      while (isWhiteSpace(ch)) {
        if (ch === 9 && state.firstTabInLine === -1) {
          state.firstTabInLine = state.position;
        }
        ch = state.input.charCodeAt(++state.position);
      }
      if (allowComments && ch === 35) {
        do {
          ch = state.input.charCodeAt(++state.position);
        } while (ch !== 10 && ch !== 13 && ch !== 0);
      }
      if (isEol(ch)) {
        readLineBreak(state);
        ch = state.input.charCodeAt(state.position);
        lineBreaks++;
        state.lineIndent = 0;
        while (ch === 32) {
          state.lineIndent++;
          ch = state.input.charCodeAt(++state.position);
        }
      } else {
        break;
      }
    }
    if (checkIndent !== -1 && lineBreaks !== 0 && state.lineIndent < checkIndent) {
      throwWarning(state, "deficient indentation");
    }
    return lineBreaks;
  }
  function testDocumentSeparator(state) {
    let _position = state.position;
    let ch = state.input.charCodeAt(_position);
    if ((ch === 45 || ch === 46) && ch === state.input.charCodeAt(_position + 1) && ch === state.input.charCodeAt(_position + 2)) {
      _position += 3;
      ch = state.input.charCodeAt(_position);
      if (ch === 0 || isWsOrEol(ch)) {
        return true;
      }
    }
    return false;
  }
  function writeFoldedLines(state, count) {
    if (count === 1) {
      state.result += " ";
    } else if (count > 1) {
      state.result += common2.repeat("\n", count - 1);
    }
  }
  function readPlainScalar(state, nodeIndent, withinFlowCollection) {
    let captureStart;
    let captureEnd;
    let hasPendingContent;
    let _line;
    let _lineStart;
    let _lineIndent;
    const _kind = state.kind;
    const _result = state.result;
    let ch = state.input.charCodeAt(state.position);
    if (isWsOrEol(ch) || isFlowIndicator(ch) || ch === 35 || ch === 38 || ch === 42 || ch === 33 || ch === 124 || ch === 62 || ch === 39 || ch === 34 || ch === 37 || ch === 64 || ch === 96) {
      return false;
    }
    if (ch === 63 || ch === 45) {
      const following = state.input.charCodeAt(state.position + 1);
      if (isWsOrEol(following) || withinFlowCollection && isFlowIndicator(following)) {
        return false;
      }
    }
    state.kind = "scalar";
    state.result = "";
    captureStart = captureEnd = state.position;
    hasPendingContent = false;
    while (ch !== 0) {
      if (ch === 58) {
        const following = state.input.charCodeAt(state.position + 1);
        if (isWsOrEol(following) || withinFlowCollection && isFlowIndicator(following)) {
          break;
        }
      } else if (ch === 35) {
        const preceding = state.input.charCodeAt(state.position - 1);
        if (isWsOrEol(preceding)) {
          break;
        }
      } else if (state.position === state.lineStart && testDocumentSeparator(state) || withinFlowCollection && isFlowIndicator(ch)) {
        break;
      } else if (isEol(ch)) {
        _line = state.line;
        _lineStart = state.lineStart;
        _lineIndent = state.lineIndent;
        skipSeparationSpace(state, false, -1);
        if (state.lineIndent >= nodeIndent) {
          hasPendingContent = true;
          ch = state.input.charCodeAt(state.position);
          continue;
        } else {
          state.position = captureEnd;
          state.line = _line;
          state.lineStart = _lineStart;
          state.lineIndent = _lineIndent;
          break;
        }
      }
      if (hasPendingContent) {
        captureSegment(state, captureStart, captureEnd, false);
        writeFoldedLines(state, state.line - _line);
        captureStart = captureEnd = state.position;
        hasPendingContent = false;
      }
      if (!isWhiteSpace(ch)) {
        captureEnd = state.position + 1;
      }
      ch = state.input.charCodeAt(++state.position);
    }
    captureSegment(state, captureStart, captureEnd, false);
    if (state.result) {
      return true;
    }
    state.kind = _kind;
    state.result = _result;
    return false;
  }
  function readSingleQuotedScalar(state, nodeIndent) {
    let captureStart;
    let captureEnd;
    let ch = state.input.charCodeAt(state.position);
    if (ch !== 39) {
      return false;
    }
    state.kind = "scalar";
    state.result = "";
    state.position++;
    captureStart = captureEnd = state.position;
    while ((ch = state.input.charCodeAt(state.position)) !== 0) {
      if (ch === 39) {
        captureSegment(state, captureStart, state.position, true);
        ch = state.input.charCodeAt(++state.position);
        if (ch === 39) {
          captureStart = state.position;
          state.position++;
          captureEnd = state.position;
        } else {
          return true;
        }
      } else if (isEol(ch)) {
        captureSegment(state, captureStart, captureEnd, true);
        writeFoldedLines(state, skipSeparationSpace(state, false, nodeIndent));
        captureStart = captureEnd = state.position;
      } else if (state.position === state.lineStart && testDocumentSeparator(state)) {
        throwError(state, "unexpected end of the document within a single quoted scalar");
      } else {
        state.position++;
        if (!isWhiteSpace(ch)) {
          captureEnd = state.position;
        }
      }
    }
    throwError(state, "unexpected end of the stream within a single quoted scalar");
  }
  function readDoubleQuotedScalar(state, nodeIndent) {
    let captureStart;
    let captureEnd;
    let tmp;
    let ch = state.input.charCodeAt(state.position);
    if (ch !== 34) {
      return false;
    }
    state.kind = "scalar";
    state.result = "";
    state.position++;
    captureStart = captureEnd = state.position;
    while ((ch = state.input.charCodeAt(state.position)) !== 0) {
      if (ch === 34) {
        captureSegment(state, captureStart, state.position, true);
        state.position++;
        return true;
      } else if (ch === 92) {
        captureSegment(state, captureStart, state.position, true);
        ch = state.input.charCodeAt(++state.position);
        if (isEol(ch)) {
          skipSeparationSpace(state, false, nodeIndent);
        } else if (ch < 256 && simpleEscapeCheck[ch]) {
          state.result += simpleEscapeMap[ch];
          state.position++;
        } else if ((tmp = escapedHexLen(ch)) > 0) {
          let hexLength = tmp;
          let hexResult = 0;
          for (; hexLength > 0; hexLength--) {
            ch = state.input.charCodeAt(++state.position);
            if ((tmp = fromHexCode(ch)) >= 0) {
              hexResult = (hexResult << 4) + tmp;
            } else {
              throwError(state, "expected hexadecimal character");
            }
          }
          state.result += charFromCodepoint(hexResult);
          state.position++;
        } else {
          throwError(state, "unknown escape sequence");
        }
        captureStart = captureEnd = state.position;
      } else if (isEol(ch)) {
        captureSegment(state, captureStart, captureEnd, true);
        writeFoldedLines(state, skipSeparationSpace(state, false, nodeIndent));
        captureStart = captureEnd = state.position;
      } else if (state.position === state.lineStart && testDocumentSeparator(state)) {
        throwError(state, "unexpected end of the document within a double quoted scalar");
      } else {
        state.position++;
        if (!isWhiteSpace(ch)) {
          captureEnd = state.position;
        }
      }
    }
    throwError(state, "unexpected end of the stream within a double quoted scalar");
  }
  function readFlowCollection(state, nodeIndent) {
    let readNext = true;
    let _line;
    let _lineStart;
    let _pos;
    const _tag = state.tag;
    let _result;
    const _anchor = state.anchor;
    let terminator;
    let isPair;
    let isExplicitPair;
    let isMapping;
    const overridableKeys = /* @__PURE__ */ Object.create(null);
    let keyNode;
    let keyTag;
    let valueNode;
    let ch = state.input.charCodeAt(state.position);
    if (ch === 91) {
      terminator = 93;
      isMapping = false;
      _result = [];
    } else if (ch === 123) {
      terminator = 125;
      isMapping = true;
      _result = {};
    } else {
      return false;
    }
    if (state.anchor !== null) {
      storeAnchor(state, state.anchor, _result);
    }
    ch = state.input.charCodeAt(++state.position);
    while (ch !== 0) {
      skipSeparationSpace(state, true, nodeIndent);
      ch = state.input.charCodeAt(state.position);
      if (ch === terminator) {
        state.position++;
        state.tag = _tag;
        state.anchor = _anchor;
        state.kind = isMapping ? "mapping" : "sequence";
        state.result = _result;
        return true;
      } else if (!readNext) {
        throwError(state, "missed comma between flow collection entries");
      } else if (ch === 44) {
        throwError(state, "expected the node content, but found ','");
      }
      keyTag = keyNode = valueNode = null;
      isPair = isExplicitPair = false;
      if (ch === 63) {
        const following = state.input.charCodeAt(state.position + 1);
        if (isWsOrEol(following)) {
          isPair = isExplicitPair = true;
          state.position++;
          skipSeparationSpace(state, true, nodeIndent);
        }
      }
      _line = state.line;
      _lineStart = state.lineStart;
      _pos = state.position;
      composeNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
      keyTag = state.tag;
      keyNode = state.result;
      skipSeparationSpace(state, true, nodeIndent);
      ch = state.input.charCodeAt(state.position);
      if ((isExplicitPair || state.line === _line) && ch === 58) {
        isPair = true;
        ch = state.input.charCodeAt(++state.position);
        skipSeparationSpace(state, true, nodeIndent);
        composeNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
        valueNode = state.result;
      }
      if (isMapping) {
        storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, valueNode, _line, _lineStart, _pos);
      } else if (isPair) {
        _result.push(storeMappingPair(state, null, overridableKeys, keyTag, keyNode, valueNode, _line, _lineStart, _pos));
      } else {
        _result.push(keyNode);
      }
      skipSeparationSpace(state, true, nodeIndent);
      ch = state.input.charCodeAt(state.position);
      if (ch === 44) {
        readNext = true;
        ch = state.input.charCodeAt(++state.position);
      } else {
        readNext = false;
      }
    }
    throwError(state, "unexpected end of the stream within a flow collection");
  }
  function readBlockScalar(state, nodeIndent) {
    let folding;
    let chomping = CHOMPING_CLIP;
    let didReadContent = false;
    let detectedIndent = false;
    let textIndent = nodeIndent;
    let emptyLines = 0;
    let atMoreIndented = false;
    let tmp;
    let ch = state.input.charCodeAt(state.position);
    if (ch === 124) {
      folding = false;
    } else if (ch === 62) {
      folding = true;
    } else {
      return false;
    }
    state.kind = "scalar";
    state.result = "";
    while (ch !== 0) {
      ch = state.input.charCodeAt(++state.position);
      if (ch === 43 || ch === 45) {
        if (CHOMPING_CLIP === chomping) {
          chomping = ch === 43 ? CHOMPING_KEEP : CHOMPING_STRIP;
        } else {
          throwError(state, "repeat of a chomping mode identifier");
        }
      } else if ((tmp = fromDecimalCode(ch)) >= 0) {
        if (tmp === 0) {
          throwError(state, "bad explicit indentation width of a block scalar; it cannot be less than one");
        } else if (!detectedIndent) {
          textIndent = nodeIndent + tmp - 1;
          detectedIndent = true;
        } else {
          throwError(state, "repeat of an indentation width identifier");
        }
      } else {
        break;
      }
    }
    if (isWhiteSpace(ch)) {
      do {
        ch = state.input.charCodeAt(++state.position);
      } while (isWhiteSpace(ch));
      if (ch === 35) {
        do {
          ch = state.input.charCodeAt(++state.position);
        } while (!isEol(ch) && ch !== 0);
      }
    }
    while (ch !== 0) {
      readLineBreak(state);
      state.lineIndent = 0;
      ch = state.input.charCodeAt(state.position);
      while ((!detectedIndent || state.lineIndent < textIndent) && ch === 32) {
        state.lineIndent++;
        ch = state.input.charCodeAt(++state.position);
      }
      if (!detectedIndent && state.lineIndent > textIndent) {
        textIndent = state.lineIndent;
      }
      if (isEol(ch)) {
        emptyLines++;
        continue;
      }
      if (!detectedIndent && textIndent === 0) {
        throwError(state, "missing indentation for block scalar");
      }
      if (state.lineIndent < textIndent) {
        if (chomping === CHOMPING_KEEP) {
          state.result += common2.repeat("\n", didReadContent ? 1 + emptyLines : emptyLines);
        } else if (chomping === CHOMPING_CLIP) {
          if (didReadContent) {
            state.result += "\n";
          }
        }
        break;
      }
      if (folding) {
        if (isWhiteSpace(ch)) {
          atMoreIndented = true;
          state.result += common2.repeat("\n", didReadContent ? 1 + emptyLines : emptyLines);
        } else if (atMoreIndented) {
          atMoreIndented = false;
          state.result += common2.repeat("\n", emptyLines + 1);
        } else if (emptyLines === 0) {
          if (didReadContent) {
            state.result += " ";
          }
        } else {
          state.result += common2.repeat("\n", emptyLines);
        }
      } else {
        state.result += common2.repeat("\n", didReadContent ? 1 + emptyLines : emptyLines);
      }
      didReadContent = true;
      detectedIndent = true;
      emptyLines = 0;
      const captureStart = state.position;
      while (!isEol(ch) && ch !== 0) {
        ch = state.input.charCodeAt(++state.position);
      }
      captureSegment(state, captureStart, state.position, false);
    }
    return true;
  }
  function readBlockSequence(state, nodeIndent) {
    const _tag = state.tag;
    const _anchor = state.anchor;
    const _result = [];
    let detected = false;
    if (state.firstTabInLine !== -1) return false;
    if (state.anchor !== null) {
      storeAnchor(state, state.anchor, _result);
    }
    let ch = state.input.charCodeAt(state.position);
    while (ch !== 0) {
      if (state.firstTabInLine !== -1) {
        state.position = state.firstTabInLine;
        throwError(state, "tab characters must not be used in indentation");
      }
      if (ch !== 45) {
        break;
      }
      const following = state.input.charCodeAt(state.position + 1);
      if (!isWsOrEol(following)) {
        break;
      }
      detected = true;
      state.position++;
      if (skipSeparationSpace(state, true, -1)) {
        if (state.lineIndent <= nodeIndent) {
          _result.push(null);
          ch = state.input.charCodeAt(state.position);
          continue;
        }
      }
      const _line = state.line;
      composeNode(state, nodeIndent, CONTEXT_BLOCK_IN, false, true);
      _result.push(state.result);
      skipSeparationSpace(state, true, -1);
      ch = state.input.charCodeAt(state.position);
      if ((state.line === _line || state.lineIndent > nodeIndent) && ch !== 0) {
        throwError(state, "bad indentation of a sequence entry");
      } else if (state.lineIndent < nodeIndent) {
        break;
      }
    }
    if (detected) {
      state.tag = _tag;
      state.anchor = _anchor;
      state.kind = "sequence";
      state.result = _result;
      return true;
    }
    return false;
  }
  function readBlockMapping(state, nodeIndent, flowIndent) {
    let allowCompact;
    let _keyLine;
    let _keyLineStart;
    let _keyPos;
    const _tag = state.tag;
    const _anchor = state.anchor;
    const _result = {};
    const overridableKeys = /* @__PURE__ */ Object.create(null);
    let keyTag = null;
    let keyNode = null;
    let valueNode = null;
    let atExplicitKey = false;
    let detected = false;
    if (state.firstTabInLine !== -1) return false;
    if (state.anchor !== null) {
      storeAnchor(state, state.anchor, _result);
    }
    let ch = state.input.charCodeAt(state.position);
    while (ch !== 0) {
      if (!atExplicitKey && state.firstTabInLine !== -1) {
        state.position = state.firstTabInLine;
        throwError(state, "tab characters must not be used in indentation");
      }
      const following = state.input.charCodeAt(state.position + 1);
      const _line = state.line;
      if ((ch === 63 || ch === 58) && isWsOrEol(following)) {
        if (ch === 63) {
          if (atExplicitKey) {
            storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, null, _keyLine, _keyLineStart, _keyPos);
            keyTag = keyNode = valueNode = null;
          }
          detected = true;
          atExplicitKey = true;
          allowCompact = true;
        } else if (atExplicitKey) {
          atExplicitKey = false;
          allowCompact = true;
        } else {
          throwError(state, "incomplete explicit mapping pair; a key node is missed; or followed by a non-tabulated empty line");
        }
        state.position += 1;
        ch = following;
      } else {
        _keyLine = state.line;
        _keyLineStart = state.lineStart;
        _keyPos = state.position;
        if (!composeNode(state, flowIndent, CONTEXT_FLOW_OUT, false, true)) {
          break;
        }
        if (state.line === _line) {
          ch = state.input.charCodeAt(state.position);
          while (isWhiteSpace(ch)) {
            ch = state.input.charCodeAt(++state.position);
          }
          if (ch === 58) {
            ch = state.input.charCodeAt(++state.position);
            if (!isWsOrEol(ch)) {
              throwError(state, "a whitespace character is expected after the key-value separator within a block mapping");
            }
            if (atExplicitKey) {
              storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, null, _keyLine, _keyLineStart, _keyPos);
              keyTag = keyNode = valueNode = null;
            }
            detected = true;
            atExplicitKey = false;
            allowCompact = false;
            keyTag = state.tag;
            keyNode = state.result;
          } else if (detected) {
            throwError(state, "can not read an implicit mapping pair; a colon is missed");
          } else {
            state.tag = _tag;
            state.anchor = _anchor;
            return true;
          }
        } else if (detected) {
          throwError(state, "can not read a block mapping entry; a multiline key may not be an implicit key");
        } else {
          state.tag = _tag;
          state.anchor = _anchor;
          return true;
        }
      }
      if (state.line === _line || state.lineIndent > nodeIndent) {
        if (atExplicitKey) {
          _keyLine = state.line;
          _keyLineStart = state.lineStart;
          _keyPos = state.position;
        }
        if (composeNode(state, nodeIndent, CONTEXT_BLOCK_OUT, true, allowCompact)) {
          if (atExplicitKey) {
            keyNode = state.result;
          } else {
            valueNode = state.result;
          }
        }
        if (!atExplicitKey) {
          storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, valueNode, _keyLine, _keyLineStart, _keyPos);
          keyTag = keyNode = valueNode = null;
        }
        skipSeparationSpace(state, true, -1);
        ch = state.input.charCodeAt(state.position);
      }
      if ((state.line === _line || state.lineIndent > nodeIndent) && ch !== 0) {
        throwError(state, "bad indentation of a mapping entry");
      } else if (state.lineIndent < nodeIndent) {
        break;
      }
    }
    if (atExplicitKey) {
      storeMappingPair(state, _result, overridableKeys, keyTag, keyNode, null, _keyLine, _keyLineStart, _keyPos);
    }
    if (detected) {
      state.tag = _tag;
      state.anchor = _anchor;
      state.kind = "mapping";
      state.result = _result;
    }
    return detected;
  }
  function readTagProperty(state) {
    let isVerbatim = false;
    let isNamed = false;
    let tagHandle;
    let tagName;
    let ch = state.input.charCodeAt(state.position);
    if (ch !== 33) return false;
    if (state.tag !== null) {
      throwError(state, "duplication of a tag property");
    }
    ch = state.input.charCodeAt(++state.position);
    if (ch === 60) {
      isVerbatim = true;
      ch = state.input.charCodeAt(++state.position);
    } else if (ch === 33) {
      isNamed = true;
      tagHandle = "!!";
      ch = state.input.charCodeAt(++state.position);
    } else {
      tagHandle = "!";
    }
    let _position = state.position;
    if (isVerbatim) {
      do {
        ch = state.input.charCodeAt(++state.position);
      } while (ch !== 0 && ch !== 62);
      if (state.position < state.length) {
        tagName = state.input.slice(_position, state.position);
        ch = state.input.charCodeAt(++state.position);
      } else {
        throwError(state, "unexpected end of the stream within a verbatim tag");
      }
    } else {
      while (ch !== 0 && !isWsOrEol(ch)) {
        if (ch === 33) {
          if (!isNamed) {
            tagHandle = state.input.slice(_position - 1, state.position + 1);
            if (!PATTERN_TAG_HANDLE.test(tagHandle)) {
              throwError(state, "named tag handle cannot contain such characters");
            }
            isNamed = true;
            _position = state.position + 1;
          } else {
            throwError(state, "tag suffix cannot contain exclamation marks");
          }
        }
        ch = state.input.charCodeAt(++state.position);
      }
      tagName = state.input.slice(_position, state.position);
      if (PATTERN_FLOW_INDICATORS.test(tagName)) {
        throwError(state, "tag suffix cannot contain flow indicator characters");
      }
    }
    if (tagName && !PATTERN_TAG_URI.test(tagName)) {
      throwError(state, "tag name cannot contain such characters: " + tagName);
    }
    try {
      tagName = decodeURIComponent(tagName);
    } catch (err) {
      throwError(state, "tag name is malformed: " + tagName);
    }
    if (isVerbatim) {
      state.tag = tagName;
    } else if (_hasOwnProperty.call(state.tagMap, tagHandle)) {
      state.tag = state.tagMap[tagHandle] + tagName;
    } else if (tagHandle === "!") {
      state.tag = "!" + tagName;
    } else if (tagHandle === "!!") {
      state.tag = "tag:yaml.org,2002:" + tagName;
    } else {
      throwError(state, 'undeclared tag handle "' + tagHandle + '"');
    }
    return true;
  }
  function readAnchorProperty(state) {
    let ch = state.input.charCodeAt(state.position);
    if (ch !== 38) return false;
    if (state.anchor !== null) {
      throwError(state, "duplication of an anchor property");
    }
    ch = state.input.charCodeAt(++state.position);
    const _position = state.position;
    while (ch !== 0 && !isWsOrEol(ch) && !isFlowIndicator(ch)) {
      ch = state.input.charCodeAt(++state.position);
    }
    if (state.position === _position) {
      throwError(state, "name of an anchor node must contain at least one character");
    }
    state.anchor = state.input.slice(_position, state.position);
    return true;
  }
  function readAlias(state) {
    let ch = state.input.charCodeAt(state.position);
    if (ch !== 42) return false;
    ch = state.input.charCodeAt(++state.position);
    const _position = state.position;
    while (ch !== 0 && !isWsOrEol(ch) && !isFlowIndicator(ch)) {
      ch = state.input.charCodeAt(++state.position);
    }
    if (state.position === _position) {
      throwError(state, "name of an alias node must contain at least one character");
    }
    const alias = state.input.slice(_position, state.position);
    if (!_hasOwnProperty.call(state.anchorMap, alias)) {
      throwError(state, 'unidentified alias "' + alias + '"');
    }
    state.result = state.anchorMap[alias];
    skipSeparationSpace(state, true, -1);
    return true;
  }
  function tryReadBlockMappingFromProperty(state, propertyStart, nodeIndent, flowIndent) {
    const fallbackState = snapshotState(state);
    beginAnchorTransaction(state);
    restoreState(state, propertyStart);
    state.tag = null;
    state.anchor = null;
    state.kind = null;
    state.result = null;
    if (readBlockMapping(state, nodeIndent, flowIndent) && state.kind === "mapping") {
      commitAnchorTransaction(state);
      return true;
    }
    rollbackAnchorTransaction(state);
    restoreState(state, fallbackState);
    return false;
  }
  function composeNode(state, parentIndent, nodeContext, allowToSeek, allowCompact) {
    let allowBlockScalars;
    let allowBlockCollections;
    let indentStatus = 1;
    let atNewLine = false;
    let hasContent = false;
    let propertyStart = null;
    let type2;
    let flowIndent;
    let blockIndent;
    if (state.depth >= state.maxDepth) {
      throwError(state, "nesting exceeded maxDepth (" + state.maxDepth + ")");
    }
    state.depth += 1;
    if (state.listener !== null) {
      state.listener("open", state);
    }
    state.tag = null;
    state.anchor = null;
    state.kind = null;
    state.result = null;
    const allowBlockStyles = allowBlockScalars = allowBlockCollections = CONTEXT_BLOCK_OUT === nodeContext || CONTEXT_BLOCK_IN === nodeContext;
    if (allowToSeek) {
      if (skipSeparationSpace(state, true, -1)) {
        atNewLine = true;
        if (state.lineIndent > parentIndent) {
          indentStatus = 1;
        } else if (state.lineIndent === parentIndent) {
          indentStatus = 0;
        } else if (state.lineIndent < parentIndent) {
          indentStatus = -1;
        }
      }
    }
    if (indentStatus === 1) {
      while (true) {
        const ch = state.input.charCodeAt(state.position);
        const propertyState = snapshotState(state);
        if (atNewLine && (ch === 33 && state.tag !== null || ch === 38 && state.anchor !== null)) {
          break;
        }
        if (!readTagProperty(state) && !readAnchorProperty(state)) {
          break;
        }
        if (propertyStart === null) {
          propertyStart = propertyState;
        }
        if (skipSeparationSpace(state, true, -1)) {
          atNewLine = true;
          allowBlockCollections = allowBlockStyles;
          if (state.lineIndent > parentIndent) {
            indentStatus = 1;
          } else if (state.lineIndent === parentIndent) {
            indentStatus = 0;
          } else if (state.lineIndent < parentIndent) {
            indentStatus = -1;
          }
        } else {
          allowBlockCollections = false;
        }
      }
    }
    if (allowBlockCollections) {
      allowBlockCollections = atNewLine || allowCompact;
    }
    if (indentStatus === 1 || CONTEXT_BLOCK_OUT === nodeContext) {
      if (CONTEXT_FLOW_IN === nodeContext || CONTEXT_FLOW_OUT === nodeContext) {
        flowIndent = parentIndent;
      } else {
        flowIndent = parentIndent + 1;
      }
      blockIndent = state.position - state.lineStart;
      if (indentStatus === 1) {
        if (allowBlockCollections && (readBlockSequence(state, blockIndent) || readBlockMapping(state, blockIndent, flowIndent)) || readFlowCollection(state, flowIndent)) {
          hasContent = true;
        } else {
          const ch = state.input.charCodeAt(state.position);
          if (propertyStart !== null && allowBlockStyles && !allowBlockCollections && ch !== 124 && ch !== 62 && tryReadBlockMappingFromProperty(
            state,
            propertyStart,
            propertyStart.position - propertyStart.lineStart,
            flowIndent
          )) {
            hasContent = true;
          } else if (allowBlockScalars && readBlockScalar(state, flowIndent) || readSingleQuotedScalar(state, flowIndent) || readDoubleQuotedScalar(state, flowIndent)) {
            hasContent = true;
          } else if (readAlias(state)) {
            hasContent = true;
            if (state.tag !== null || state.anchor !== null) {
              throwError(state, "alias node should not have any properties");
            }
          } else if (readPlainScalar(state, flowIndent, CONTEXT_FLOW_IN === nodeContext)) {
            hasContent = true;
            if (state.tag === null) {
              state.tag = "?";
            }
          }
          if (state.anchor !== null) {
            storeAnchor(state, state.anchor, state.result);
          }
        }
      } else if (indentStatus === 0) {
        hasContent = allowBlockCollections && readBlockSequence(state, blockIndent);
      }
    }
    if (state.tag === null) {
      if (state.anchor !== null) {
        storeAnchor(state, state.anchor, state.result);
      }
    } else if (state.tag === "?") {
      if (state.result !== null && state.kind !== "scalar") {
        throwError(state, 'unacceptable node kind for !<?> tag; it should be "scalar", not "' + state.kind + '"');
      }
      for (let typeIndex = 0, typeQuantity = state.implicitTypes.length; typeIndex < typeQuantity; typeIndex += 1) {
        type2 = state.implicitTypes[typeIndex];
        if (type2.resolve(state.result)) {
          state.result = type2.construct(state.result);
          state.tag = type2.tag;
          if (state.anchor !== null) {
            storeAnchor(state, state.anchor, state.result);
          }
          break;
        }
      }
    } else if (state.tag !== "!") {
      if (_hasOwnProperty.call(state.typeMap[state.kind || "fallback"], state.tag)) {
        type2 = state.typeMap[state.kind || "fallback"][state.tag];
      } else {
        type2 = null;
        const typeList = state.typeMap.multi[state.kind || "fallback"];
        for (let typeIndex = 0, typeQuantity = typeList.length; typeIndex < typeQuantity; typeIndex += 1) {
          if (state.tag.slice(0, typeList[typeIndex].tag.length) === typeList[typeIndex].tag) {
            type2 = typeList[typeIndex];
            break;
          }
        }
      }
      if (!type2) {
        throwError(state, "unknown tag !<" + state.tag + ">");
      }
      if (state.result !== null && type2.kind !== state.kind) {
        throwError(state, "unacceptable node kind for !<" + state.tag + '> tag; it should be "' + type2.kind + '", not "' + state.kind + '"');
      }
      if (!type2.resolve(state.result, state.tag)) {
        throwError(state, "cannot resolve a node with !<" + state.tag + "> explicit tag");
      } else {
        state.result = type2.construct(state.result, state.tag);
        if (state.anchor !== null) {
          storeAnchor(state, state.anchor, state.result);
        }
      }
    }
    if (state.listener !== null) {
      state.listener("close", state);
    }
    state.depth -= 1;
    return state.tag !== null || state.anchor !== null || hasContent;
  }
  function readDocument(state) {
    const documentStart = state.position;
    let hasDirectives = false;
    let ch;
    state.version = null;
    state.checkLineBreaks = state.legacy;
    state.tagMap = /* @__PURE__ */ Object.create(null);
    state.anchorMap = /* @__PURE__ */ Object.create(null);
    while ((ch = state.input.charCodeAt(state.position)) !== 0) {
      skipSeparationSpace(state, true, -1);
      ch = state.input.charCodeAt(state.position);
      if (state.lineIndent > 0 || ch !== 37) {
        break;
      }
      hasDirectives = true;
      ch = state.input.charCodeAt(++state.position);
      let _position = state.position;
      while (ch !== 0 && !isWsOrEol(ch)) {
        ch = state.input.charCodeAt(++state.position);
      }
      const directiveName = state.input.slice(_position, state.position);
      const directiveArgs = [];
      if (directiveName.length < 1) {
        throwError(state, "directive name must not be less than one character in length");
      }
      while (ch !== 0) {
        while (isWhiteSpace(ch)) {
          ch = state.input.charCodeAt(++state.position);
        }
        if (ch === 35) {
          do {
            ch = state.input.charCodeAt(++state.position);
          } while (ch !== 0 && !isEol(ch));
          break;
        }
        if (isEol(ch)) break;
        _position = state.position;
        while (ch !== 0 && !isWsOrEol(ch)) {
          ch = state.input.charCodeAt(++state.position);
        }
        directiveArgs.push(state.input.slice(_position, state.position));
      }
      if (ch !== 0) readLineBreak(state);
      if (_hasOwnProperty.call(directiveHandlers, directiveName)) {
        directiveHandlers[directiveName](state, directiveName, directiveArgs);
      } else {
        throwWarning(state, 'unknown document directive "' + directiveName + '"');
      }
    }
    skipSeparationSpace(state, true, -1);
    if (state.lineIndent === 0 && state.input.charCodeAt(state.position) === 45 && state.input.charCodeAt(state.position + 1) === 45 && state.input.charCodeAt(state.position + 2) === 45) {
      state.position += 3;
      skipSeparationSpace(state, true, -1);
    } else if (hasDirectives) {
      throwError(state, "directives end mark is expected");
    }
    composeNode(state, state.lineIndent - 1, CONTEXT_BLOCK_OUT, false, true);
    skipSeparationSpace(state, true, -1);
    if (state.checkLineBreaks && PATTERN_NON_ASCII_LINE_BREAKS.test(state.input.slice(documentStart, state.position))) {
      throwWarning(state, "non-ASCII line breaks are interpreted as content");
    }
    state.documents.push(state.result);
    if (state.position === state.lineStart && testDocumentSeparator(state)) {
      if (state.input.charCodeAt(state.position) === 46) {
        state.position += 3;
        skipSeparationSpace(state, true, -1);
      }
      return;
    }
    if (state.position < state.length - 1) {
      throwError(state, "end of the stream or a document separator is expected");
    }
  }
  function loadDocuments(input, options) {
    input = String(input);
    options = options || {};
    if (input.length !== 0) {
      if (input.charCodeAt(input.length - 1) !== 10 && input.charCodeAt(input.length - 1) !== 13) {
        input += "\n";
      }
      if (input.charCodeAt(0) === 65279) {
        input = input.slice(1);
      }
    }
    const state = new State(input, options);
    const nullpos = input.indexOf("\0");
    if (nullpos !== -1) {
      state.position = nullpos;
      throwError(state, "null byte is not allowed in input");
    }
    state.input += "\0";
    while (state.input.charCodeAt(state.position) === 32) {
      state.lineIndent += 1;
      state.position += 1;
    }
    while (state.position < state.length - 1) {
      readDocument(state);
    }
    return state.documents;
  }
  function loadAll2(input, iterator, options) {
    if (iterator !== null && typeof iterator === "object" && typeof options === "undefined") {
      options = iterator;
      iterator = null;
    }
    const documents = loadDocuments(input, options);
    if (typeof iterator !== "function") {
      return documents;
    }
    for (let index = 0, length = documents.length; index < length; index += 1) {
      iterator(documents[index]);
    }
  }
  function load2(input, options) {
    const documents = loadDocuments(input, options);
    if (documents.length === 0) {
      return void 0;
    } else if (documents.length === 1) {
      return documents[0];
    }
    throw new YAMLException2("expected a single document in the stream, but found more");
  }
  loader.loadAll = loadAll2;
  loader.load = load2;
  return loader;
}
var dumper = {};
var hasRequiredDumper;
function requireDumper() {
  if (hasRequiredDumper) return dumper;
  hasRequiredDumper = 1;
  const common2 = requireCommon();
  const YAMLException2 = requireException();
  const DEFAULT_SCHEMA2 = require_default();
  const _toString = Object.prototype.toString;
  const _hasOwnProperty = Object.prototype.hasOwnProperty;
  const CHAR_BOM = 65279;
  const CHAR_TAB = 9;
  const CHAR_LINE_FEED = 10;
  const CHAR_CARRIAGE_RETURN = 13;
  const CHAR_SPACE = 32;
  const CHAR_EXCLAMATION = 33;
  const CHAR_DOUBLE_QUOTE = 34;
  const CHAR_SHARP = 35;
  const CHAR_PERCENT = 37;
  const CHAR_AMPERSAND = 38;
  const CHAR_SINGLE_QUOTE = 39;
  const CHAR_ASTERISK = 42;
  const CHAR_COMMA = 44;
  const CHAR_MINUS = 45;
  const CHAR_COLON = 58;
  const CHAR_EQUALS = 61;
  const CHAR_GREATER_THAN = 62;
  const CHAR_QUESTION = 63;
  const CHAR_COMMERCIAL_AT = 64;
  const CHAR_LEFT_SQUARE_BRACKET = 91;
  const CHAR_RIGHT_SQUARE_BRACKET = 93;
  const CHAR_GRAVE_ACCENT = 96;
  const CHAR_LEFT_CURLY_BRACKET = 123;
  const CHAR_VERTICAL_LINE = 124;
  const CHAR_RIGHT_CURLY_BRACKET = 125;
  const ESCAPE_SEQUENCES = {};
  ESCAPE_SEQUENCES[0] = "\\0";
  ESCAPE_SEQUENCES[7] = "\\a";
  ESCAPE_SEQUENCES[8] = "\\b";
  ESCAPE_SEQUENCES[9] = "\\t";
  ESCAPE_SEQUENCES[10] = "\\n";
  ESCAPE_SEQUENCES[11] = "\\v";
  ESCAPE_SEQUENCES[12] = "\\f";
  ESCAPE_SEQUENCES[13] = "\\r";
  ESCAPE_SEQUENCES[27] = "\\e";
  ESCAPE_SEQUENCES[34] = '\\"';
  ESCAPE_SEQUENCES[92] = "\\\\";
  ESCAPE_SEQUENCES[133] = "\\N";
  ESCAPE_SEQUENCES[160] = "\\_";
  ESCAPE_SEQUENCES[8232] = "\\L";
  ESCAPE_SEQUENCES[8233] = "\\P";
  const DEPRECATED_BOOLEANS_SYNTAX = [
    "y",
    "Y",
    "yes",
    "Yes",
    "YES",
    "on",
    "On",
    "ON",
    "n",
    "N",
    "no",
    "No",
    "NO",
    "off",
    "Off",
    "OFF"
  ];
  const DEPRECATED_BASE60_SYNTAX = /^[-+]?[0-9_]+(?::[0-9_]+)+(?:\.[0-9_]*)?$/;
  function compileStyleMap(schema2, map2) {
    if (map2 === null) return {};
    const result = {};
    const keys = Object.keys(map2);
    for (let index = 0, length = keys.length; index < length; index += 1) {
      let tag = keys[index];
      let style = String(map2[tag]);
      if (tag.slice(0, 2) === "!!") {
        tag = "tag:yaml.org,2002:" + tag.slice(2);
      }
      const type2 = schema2.compiledTypeMap["fallback"][tag];
      if (type2 && _hasOwnProperty.call(type2.styleAliases, style)) {
        style = type2.styleAliases[style];
      }
      result[tag] = style;
    }
    return result;
  }
  function encodeHex(character) {
    let handle;
    let length;
    const string = character.toString(16).toUpperCase();
    if (character <= 255) {
      handle = "x";
      length = 2;
    } else if (character <= 65535) {
      handle = "u";
      length = 4;
    } else if (character <= 4294967295) {
      handle = "U";
      length = 8;
    } else {
      throw new YAMLException2("code point within a string may not be greater than 0xFFFFFFFF");
    }
    return "\\" + handle + common2.repeat("0", length - string.length) + string;
  }
  const QUOTING_TYPE_SINGLE = 1;
  const QUOTING_TYPE_DOUBLE = 2;
  function State(options) {
    this.schema = options["schema"] || DEFAULT_SCHEMA2;
    this.indent = Math.max(1, options["indent"] || 2);
    this.noArrayIndent = options["noArrayIndent"] || false;
    this.skipInvalid = options["skipInvalid"] || false;
    this.flowLevel = common2.isNothing(options["flowLevel"]) ? -1 : options["flowLevel"];
    this.styleMap = compileStyleMap(this.schema, options["styles"] || null);
    this.sortKeys = options["sortKeys"] || false;
    this.lineWidth = options["lineWidth"] || 80;
    this.noRefs = options["noRefs"] || false;
    this.noCompatMode = options["noCompatMode"] || false;
    this.condenseFlow = options["condenseFlow"] || false;
    this.quotingType = options["quotingType"] === '"' ? QUOTING_TYPE_DOUBLE : QUOTING_TYPE_SINGLE;
    this.forceQuotes = options["forceQuotes"] || false;
    this.replacer = typeof options["replacer"] === "function" ? options["replacer"] : null;
    this.implicitTypes = this.schema.compiledImplicit;
    this.explicitTypes = this.schema.compiledExplicit;
    this.tag = null;
    this.result = "";
    this.duplicates = [];
    this.usedDuplicates = null;
  }
  function indentString(string, spaces) {
    const ind = common2.repeat(" ", spaces);
    let position = 0;
    let result = "";
    const length = string.length;
    while (position < length) {
      let line;
      const next = string.indexOf("\n", position);
      if (next === -1) {
        line = string.slice(position);
        position = length;
      } else {
        line = string.slice(position, next + 1);
        position = next + 1;
      }
      if (line.length && line !== "\n") result += ind;
      result += line;
    }
    return result;
  }
  function generateNextLine(state, level) {
    return "\n" + common2.repeat(" ", state.indent * level);
  }
  function testImplicitResolving(state, str2) {
    for (let index = 0, length = state.implicitTypes.length; index < length; index += 1) {
      const type2 = state.implicitTypes[index];
      if (type2.resolve(str2)) {
        return true;
      }
    }
    return false;
  }
  function isWhitespace(c) {
    return c === CHAR_SPACE || c === CHAR_TAB;
  }
  function isPrintable(c) {
    return c >= 32 && c <= 126 || c >= 161 && c <= 55295 && c !== 8232 && c !== 8233 || c >= 57344 && c <= 65533 && c !== CHAR_BOM || c >= 65536 && c <= 1114111;
  }
  function isNsCharOrWhitespace(c) {
    return isPrintable(c) && c !== CHAR_BOM && // - b-char
    c !== CHAR_CARRIAGE_RETURN && c !== CHAR_LINE_FEED;
  }
  function isPlainSafe(c, prev, inblock) {
    const cIsNsCharOrWhitespace = isNsCharOrWhitespace(c);
    const cIsNsChar = cIsNsCharOrWhitespace && !isWhitespace(c);
    return (
      // ns-plain-safe
      (inblock ? cIsNsCharOrWhitespace : cIsNsCharOrWhitespace && // - c-flow-indicator
      c !== CHAR_COMMA && c !== CHAR_LEFT_SQUARE_BRACKET && c !== CHAR_RIGHT_SQUARE_BRACKET && c !== CHAR_LEFT_CURLY_BRACKET && c !== CHAR_RIGHT_CURLY_BRACKET) && // ns-plain-char
      c !== CHAR_SHARP && // false on '#'
      !(prev === CHAR_COLON && !cIsNsChar) || // false on ': '
      isNsCharOrWhitespace(prev) && !isWhitespace(prev) && c === CHAR_SHARP || // change to true on '[^ ]#'
      prev === CHAR_COLON && cIsNsChar
    );
  }
  function isPlainSafeFirst(c) {
    return isPrintable(c) && c !== CHAR_BOM && !isWhitespace(c) && // - s-white
    // - (c-indicator ::=
    // “-” | “?” | “:” | “,” | “[” | “]” | “{” | “}”
    c !== CHAR_MINUS && c !== CHAR_QUESTION && c !== CHAR_COLON && c !== CHAR_COMMA && c !== CHAR_LEFT_SQUARE_BRACKET && c !== CHAR_RIGHT_SQUARE_BRACKET && c !== CHAR_LEFT_CURLY_BRACKET && c !== CHAR_RIGHT_CURLY_BRACKET && // | “#” | “&” | “*” | “!” | “|” | “=” | “>” | “'” | “"”
    c !== CHAR_SHARP && c !== CHAR_AMPERSAND && c !== CHAR_ASTERISK && c !== CHAR_EXCLAMATION && c !== CHAR_VERTICAL_LINE && c !== CHAR_EQUALS && c !== CHAR_GREATER_THAN && c !== CHAR_SINGLE_QUOTE && c !== CHAR_DOUBLE_QUOTE && // | “%” | “@” | “`”)
    c !== CHAR_PERCENT && c !== CHAR_COMMERCIAL_AT && c !== CHAR_GRAVE_ACCENT;
  }
  function isPlainSafeLast(c) {
    return !isWhitespace(c) && c !== CHAR_COLON;
  }
  function codePointAt(string, pos) {
    const first = string.charCodeAt(pos);
    let second;
    if (first >= 55296 && first <= 56319 && pos + 1 < string.length) {
      second = string.charCodeAt(pos + 1);
      if (second >= 56320 && second <= 57343) {
        return (first - 55296) * 1024 + second - 56320 + 65536;
      }
    }
    return first;
  }
  function needIndentIndicator(string) {
    const leadingSpaceRe = /^\n* /;
    return leadingSpaceRe.test(string);
  }
  const STYLE_PLAIN = 1;
  const STYLE_SINGLE = 2;
  const STYLE_LITERAL = 3;
  const STYLE_FOLDED = 4;
  const STYLE_DOUBLE = 5;
  function chooseScalarStyle(string, singleLineOnly, indentPerLevel, lineWidth, testAmbiguousType, quotingType, forceQuotes, inblock) {
    let i;
    let char = 0;
    let prevChar = null;
    let hasLineBreak = false;
    let hasFoldableLine = false;
    const shouldTrackWidth = lineWidth !== -1;
    let previousLineBreak = -1;
    let plain = isPlainSafeFirst(codePointAt(string, 0)) && isPlainSafeLast(codePointAt(string, string.length - 1));
    if (singleLineOnly || forceQuotes) {
      for (i = 0; i < string.length; char >= 65536 ? i += 2 : i++) {
        char = codePointAt(string, i);
        if (!isPrintable(char)) {
          return STYLE_DOUBLE;
        }
        plain = plain && isPlainSafe(char, prevChar, inblock);
        prevChar = char;
      }
    } else {
      for (i = 0; i < string.length; char >= 65536 ? i += 2 : i++) {
        char = codePointAt(string, i);
        if (char === CHAR_LINE_FEED) {
          hasLineBreak = true;
          if (shouldTrackWidth) {
            hasFoldableLine = hasFoldableLine || // Foldable line = too long, and not more-indented.
            i - previousLineBreak - 1 > lineWidth && string[previousLineBreak + 1] !== " ";
            previousLineBreak = i;
          }
        } else if (!isPrintable(char)) {
          return STYLE_DOUBLE;
        }
        plain = plain && isPlainSafe(char, prevChar, inblock);
        prevChar = char;
      }
      hasFoldableLine = hasFoldableLine || shouldTrackWidth && (i - previousLineBreak - 1 > lineWidth && string[previousLineBreak + 1] !== " ");
    }
    if (!hasLineBreak && !hasFoldableLine) {
      if (plain && !forceQuotes && !testAmbiguousType(string)) {
        return STYLE_PLAIN;
      }
      return quotingType === QUOTING_TYPE_DOUBLE ? STYLE_DOUBLE : STYLE_SINGLE;
    }
    if (indentPerLevel > 9 && needIndentIndicator(string)) {
      return STYLE_DOUBLE;
    }
    if (!forceQuotes) {
      return hasFoldableLine ? STYLE_FOLDED : STYLE_LITERAL;
    }
    return quotingType === QUOTING_TYPE_DOUBLE ? STYLE_DOUBLE : STYLE_SINGLE;
  }
  function writeScalar(state, string, level, iskey, inblock) {
    state.dump = (function() {
      if (string.length === 0) {
        return state.quotingType === QUOTING_TYPE_DOUBLE ? '""' : "''";
      }
      if (!state.noCompatMode) {
        if (DEPRECATED_BOOLEANS_SYNTAX.indexOf(string) !== -1 || DEPRECATED_BASE60_SYNTAX.test(string)) {
          return state.quotingType === QUOTING_TYPE_DOUBLE ? '"' + string + '"' : "'" + string + "'";
        }
      }
      const indent = state.indent * Math.max(1, level);
      const lineWidth = state.lineWidth === -1 ? -1 : Math.max(Math.min(state.lineWidth, 40), state.lineWidth - indent);
      const singleLineOnly = iskey || // No block styles in flow mode.
      state.flowLevel > -1 && level >= state.flowLevel;
      function testAmbiguity(string2) {
        return testImplicitResolving(state, string2);
      }
      switch (chooseScalarStyle(
        string,
        singleLineOnly,
        state.indent,
        lineWidth,
        testAmbiguity,
        state.quotingType,
        state.forceQuotes && !iskey,
        inblock
      )) {
        case STYLE_PLAIN:
          return string;
        case STYLE_SINGLE:
          return "'" + string.replace(/'/g, "''") + "'";
        case STYLE_LITERAL:
          return "|" + blockHeader(string, state.indent) + dropEndingNewline(indentString(string, indent));
        case STYLE_FOLDED:
          return ">" + blockHeader(string, state.indent) + dropEndingNewline(indentString(foldString(string, lineWidth), indent));
        case STYLE_DOUBLE:
          return '"' + escapeString(string) + '"';
        default:
          throw new YAMLException2("impossible error: invalid scalar style");
      }
    })();
  }
  function blockHeader(string, indentPerLevel) {
    const indentIndicator = needIndentIndicator(string) ? String(indentPerLevel) : "";
    const clip = string[string.length - 1] === "\n";
    const keep = clip && (string[string.length - 2] === "\n" || string === "\n");
    const chomp = keep ? "+" : clip ? "" : "-";
    return indentIndicator + chomp + "\n";
  }
  function dropEndingNewline(string) {
    return string[string.length - 1] === "\n" ? string.slice(0, -1) : string;
  }
  function foldString(string, width) {
    const lineRe = /(\n+)([^\n]*)/g;
    let result = (function() {
      let nextLF = string.indexOf("\n");
      nextLF = nextLF !== -1 ? nextLF : string.length;
      lineRe.lastIndex = nextLF;
      return foldLine(string.slice(0, nextLF), width);
    })();
    let prevMoreIndented = string[0] === "\n" || string[0] === " ";
    let moreIndented;
    let match;
    while (match = lineRe.exec(string)) {
      const prefix = match[1];
      const line = match[2];
      moreIndented = line[0] === " ";
      result += prefix + (!prevMoreIndented && !moreIndented && line !== "" ? "\n" : "") + foldLine(line, width);
      prevMoreIndented = moreIndented;
    }
    return result;
  }
  function foldLine(line, width) {
    if (line === "" || line[0] === " ") return line;
    const breakRe = / [^ ]/g;
    let match;
    let start = 0;
    let end;
    let curr = 0;
    let next = 0;
    let result = "";
    while (match = breakRe.exec(line)) {
      next = match.index;
      if (next - start > width) {
        end = curr > start ? curr : next;
        result += "\n" + line.slice(start, end);
        start = end + 1;
      }
      curr = next;
    }
    result += "\n";
    if (line.length - start > width && curr > start) {
      result += line.slice(start, curr) + "\n" + line.slice(curr + 1);
    } else {
      result += line.slice(start);
    }
    return result.slice(1);
  }
  function escapeString(string) {
    let result = "";
    let char = 0;
    for (let i = 0; i < string.length; char >= 65536 ? i += 2 : i++) {
      char = codePointAt(string, i);
      const escapeSeq = ESCAPE_SEQUENCES[char];
      if (!escapeSeq && isPrintable(char)) {
        result += string[i];
        if (char >= 65536) result += string[i + 1];
      } else {
        result += escapeSeq || encodeHex(char);
      }
    }
    return result;
  }
  function writeFlowSequence(state, level, object) {
    let _result = "";
    const _tag = state.tag;
    for (let index = 0, length = object.length; index < length; index += 1) {
      let value = object[index];
      if (state.replacer) {
        value = state.replacer.call(object, String(index), value);
      }
      if (writeNode(state, level, value, false, false) || typeof value === "undefined" && writeNode(state, level, null, false, false)) {
        if (_result !== "") _result += "," + (!state.condenseFlow ? " " : "");
        _result += state.dump;
      }
    }
    state.tag = _tag;
    state.dump = "[" + _result + "]";
  }
  function writeBlockSequence(state, level, object, compact) {
    let _result = "";
    const _tag = state.tag;
    for (let index = 0, length = object.length; index < length; index += 1) {
      let value = object[index];
      if (state.replacer) {
        value = state.replacer.call(object, String(index), value);
      }
      if (writeNode(state, level + 1, value, true, true, false, true) || typeof value === "undefined" && writeNode(state, level + 1, null, true, true, false, true)) {
        if (!compact || _result !== "") {
          _result += generateNextLine(state, level);
        }
        if (state.dump && CHAR_LINE_FEED === state.dump.charCodeAt(0)) {
          _result += "-";
        } else {
          _result += "- ";
        }
        _result += state.dump;
      }
    }
    state.tag = _tag;
    state.dump = _result || "[]";
  }
  function writeFlowMapping(state, level, object) {
    let _result = "";
    const _tag = state.tag;
    const objectKeyList = Object.keys(object);
    for (let index = 0, length = objectKeyList.length; index < length; index += 1) {
      let pairBuffer = "";
      if (_result !== "") pairBuffer += ", ";
      if (state.condenseFlow) pairBuffer += '"';
      const objectKey = objectKeyList[index];
      let objectValue = object[objectKey];
      if (state.replacer) {
        objectValue = state.replacer.call(object, objectKey, objectValue);
      }
      if (!writeNode(state, level, objectKey, false, false)) {
        continue;
      }
      if (state.dump.length > 1024) pairBuffer += "? ";
      pairBuffer += state.dump + (state.condenseFlow ? '"' : "") + ":" + (state.condenseFlow ? "" : " ");
      if (!writeNode(state, level, objectValue, false, false)) {
        continue;
      }
      pairBuffer += state.dump;
      _result += pairBuffer;
    }
    state.tag = _tag;
    state.dump = "{" + _result + "}";
  }
  function writeBlockMapping(state, level, object, compact) {
    let _result = "";
    const _tag = state.tag;
    const objectKeyList = Object.keys(object);
    if (state.sortKeys === true) {
      objectKeyList.sort();
    } else if (typeof state.sortKeys === "function") {
      objectKeyList.sort(state.sortKeys);
    } else if (state.sortKeys) {
      throw new YAMLException2("sortKeys must be a boolean or a function");
    }
    for (let index = 0, length = objectKeyList.length; index < length; index += 1) {
      let pairBuffer = "";
      if (!compact || _result !== "") {
        pairBuffer += generateNextLine(state, level);
      }
      const objectKey = objectKeyList[index];
      let objectValue = object[objectKey];
      if (state.replacer) {
        objectValue = state.replacer.call(object, objectKey, objectValue);
      }
      if (!writeNode(state, level + 1, objectKey, true, true, true)) {
        continue;
      }
      const explicitPair = state.tag !== null && state.tag !== "?" || state.dump && state.dump.length > 1024;
      if (explicitPair) {
        if (state.dump && CHAR_LINE_FEED === state.dump.charCodeAt(0)) {
          pairBuffer += "?";
        } else {
          pairBuffer += "? ";
        }
      }
      pairBuffer += state.dump;
      if (explicitPair) {
        pairBuffer += generateNextLine(state, level);
      }
      if (!writeNode(state, level + 1, objectValue, true, explicitPair)) {
        continue;
      }
      if (state.dump && CHAR_LINE_FEED === state.dump.charCodeAt(0)) {
        pairBuffer += ":";
      } else {
        pairBuffer += ": ";
      }
      pairBuffer += state.dump;
      _result += pairBuffer;
    }
    state.tag = _tag;
    state.dump = _result || "{}";
  }
  function detectType(state, object, explicit) {
    const typeList = explicit ? state.explicitTypes : state.implicitTypes;
    for (let index = 0, length = typeList.length; index < length; index += 1) {
      const type2 = typeList[index];
      if ((type2.instanceOf || type2.predicate) && (!type2.instanceOf || typeof object === "object" && object instanceof type2.instanceOf) && (!type2.predicate || type2.predicate(object))) {
        if (explicit) {
          if (type2.multi && type2.representName) {
            state.tag = type2.representName(object);
          } else {
            state.tag = type2.tag;
          }
        } else {
          state.tag = "?";
        }
        if (type2.represent) {
          const style = state.styleMap[type2.tag] || type2.defaultStyle;
          let _result;
          if (_toString.call(type2.represent) === "[object Function]") {
            _result = type2.represent(object, style);
          } else if (_hasOwnProperty.call(type2.represent, style)) {
            _result = type2.represent[style](object, style);
          } else {
            throw new YAMLException2("!<" + type2.tag + '> tag resolver accepts not "' + style + '" style');
          }
          state.dump = _result;
        }
        return true;
      }
    }
    return false;
  }
  function writeNode(state, level, object, block, compact, iskey, isblockseq) {
    state.tag = null;
    state.dump = object;
    if (!detectType(state, object, false)) {
      detectType(state, object, true);
    }
    const type2 = _toString.call(state.dump);
    const inblock = block;
    if (block) {
      block = state.flowLevel < 0 || state.flowLevel > level;
    }
    const objectOrArray = type2 === "[object Object]" || type2 === "[object Array]";
    let duplicateIndex;
    let duplicate;
    if (objectOrArray) {
      duplicateIndex = state.duplicates.indexOf(object);
      duplicate = duplicateIndex !== -1;
    }
    if (state.tag !== null && state.tag !== "?" || duplicate || state.indent !== 2 && level > 0) {
      compact = false;
    }
    if (duplicate && state.usedDuplicates[duplicateIndex]) {
      state.dump = "*ref_" + duplicateIndex;
    } else {
      if (objectOrArray && duplicate && !state.usedDuplicates[duplicateIndex]) {
        state.usedDuplicates[duplicateIndex] = true;
      }
      if (type2 === "[object Object]") {
        if (block && Object.keys(state.dump).length !== 0) {
          writeBlockMapping(state, level, state.dump, compact);
          if (duplicate) {
            state.dump = "&ref_" + duplicateIndex + state.dump;
          }
        } else {
          writeFlowMapping(state, level, state.dump);
          if (duplicate) {
            state.dump = "&ref_" + duplicateIndex + " " + state.dump;
          }
        }
      } else if (type2 === "[object Array]") {
        if (block && state.dump.length !== 0) {
          if (state.noArrayIndent && !isblockseq && level > 0) {
            writeBlockSequence(state, level - 1, state.dump, compact);
          } else {
            writeBlockSequence(state, level, state.dump, compact);
          }
          if (duplicate) {
            state.dump = "&ref_" + duplicateIndex + state.dump;
          }
        } else {
          writeFlowSequence(state, level, state.dump);
          if (duplicate) {
            state.dump = "&ref_" + duplicateIndex + " " + state.dump;
          }
        }
      } else if (type2 === "[object String]") {
        if (state.tag !== "?") {
          writeScalar(state, state.dump, level, iskey, inblock);
        }
      } else if (type2 === "[object Undefined]") {
        return false;
      } else {
        if (state.skipInvalid) return false;
        throw new YAMLException2("unacceptable kind of an object to dump " + type2);
      }
      if (state.tag !== null && state.tag !== "?") {
        let tagStr = encodeURI(
          state.tag[0] === "!" ? state.tag.slice(1) : state.tag
        ).replace(/!/g, "%21");
        if (state.tag[0] === "!") {
          tagStr = "!" + tagStr;
        } else if (tagStr.slice(0, 18) === "tag:yaml.org,2002:") {
          tagStr = "!!" + tagStr.slice(18);
        } else {
          tagStr = "!<" + tagStr + ">";
        }
        state.dump = tagStr + " " + state.dump;
      }
    }
    return true;
  }
  function getDuplicateReferences(object, state) {
    const objects = [];
    const duplicatesIndexes = [];
    inspectNode(object, objects, duplicatesIndexes);
    const length = duplicatesIndexes.length;
    for (let index = 0; index < length; index += 1) {
      state.duplicates.push(objects[duplicatesIndexes[index]]);
    }
    state.usedDuplicates = new Array(length);
  }
  function inspectNode(object, objects, duplicatesIndexes) {
    if (object !== null && typeof object === "object") {
      const index = objects.indexOf(object);
      if (index !== -1) {
        if (duplicatesIndexes.indexOf(index) === -1) {
          duplicatesIndexes.push(index);
        }
      } else {
        objects.push(object);
        if (Array.isArray(object)) {
          for (let i = 0, length = object.length; i < length; i += 1) {
            inspectNode(object[i], objects, duplicatesIndexes);
          }
        } else {
          const objectKeyList = Object.keys(object);
          for (let i = 0, length = objectKeyList.length; i < length; i += 1) {
            inspectNode(object[objectKeyList[i]], objects, duplicatesIndexes);
          }
        }
      }
    }
  }
  function dump2(input, options) {
    options = options || {};
    const state = new State(options);
    if (!state.noRefs) getDuplicateReferences(input, state);
    let value = input;
    if (state.replacer) {
      value = state.replacer.call({ "": value }, "", value);
    }
    if (writeNode(state, 0, value, true, true)) return state.dump + "\n";
    return "";
  }
  dumper.dump = dump2;
  return dumper;
}
var hasRequiredJsYaml;
function requireJsYaml() {
  if (hasRequiredJsYaml) return jsYaml;
  hasRequiredJsYaml = 1;
  const loader2 = requireLoader();
  const dumper2 = requireDumper();
  function renamed(from, to) {
    return function() {
      throw new Error("Function yaml." + from + " is removed in js-yaml 4. Use yaml." + to + " instead, which is now safe by default.");
    };
  }
  jsYaml.Type = requireType();
  jsYaml.Schema = requireSchema();
  jsYaml.FAILSAFE_SCHEMA = requireFailsafe();
  jsYaml.JSON_SCHEMA = requireJson();
  jsYaml.CORE_SCHEMA = requireCore();
  jsYaml.DEFAULT_SCHEMA = require_default();
  jsYaml.load = loader2.load;
  jsYaml.loadAll = loader2.loadAll;
  jsYaml.dump = dumper2.dump;
  jsYaml.YAMLException = requireException();
  jsYaml.types = {
    binary: requireBinary(),
    float: requireFloat(),
    map: requireMap(),
    null: require_null(),
    pairs: requirePairs(),
    set: requireSet(),
    timestamp: requireTimestamp(),
    bool: requireBool(),
    int: requireInt(),
    merge: requireMerge(),
    omap: requireOmap(),
    seq: requireSeq(),
    str: requireStr()
  };
  jsYaml.safeLoad = renamed("safeLoad", "load");
  jsYaml.safeLoadAll = renamed("safeLoadAll", "loadAll");
  jsYaml.safeDump = renamed("safeDump", "dump");
  return jsYaml;
}
var jsYamlExports = requireJsYaml();
var yaml = /* @__PURE__ */ getDefaultExportFromCjs(jsYamlExports);
var {
  Type,
  Schema,
  FAILSAFE_SCHEMA,
  JSON_SCHEMA,
  CORE_SCHEMA,
  DEFAULT_SCHEMA,
  load,
  loadAll,
  dump,
  YAMLException,
  types,
  safeLoad,
  safeLoadAll,
  safeDump
} = yaml;

// ../coding-agent-core/src/lib/observation-scope.ts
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
  if (!existsSync2(path)) return { allowlist: [] };
  let raw;
  try {
    raw = readFileSync7(path, "utf-8");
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
  chmodSync as chmodSync3,
  existsSync as existsSync3,
  mkdirSync as mkdirSync4,
  readFileSync as readFileSync8,
  writeFileSync as writeFileSync2
} from "node:fs";
var REFRESH_INTERVAL_MS = 30 * 60 * 1e3;
function readScopeCache(path) {
  if (!existsSync3(path)) return null;
  try {
    const raw = readFileSync8(path, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.serverScope) || typeof parsed.refreshedAt !== "number")
      return null;
    return parsed;
  } catch {
    return null;
  }
}

// ../coding-agent-core/src/lib/observation-pipeline.ts
function defaultScopeCachePath() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join10(
    xdg ?? join10(homedir4(), ".config"),
    "spellguard",
    "observation-scope.json"
  );
}
function defaultAllowlistPath() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join10(
    xdg ?? join10(homedir4(), ".config"),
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

// ../coding-agent-core/src/monitors/commit-watcher.ts
import { execFileSync as execFileSync4 } from "node:child_process";
import { dirname as dirname2, isAbsolute as isAbsolute2, resolve } from "node:path";
var GIT_EXEC_OPTS = {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"]
};
var GIT_BODY_MAX_BUFFER = 64 * 1024 * 1024;
function resolveReflogPath(workingDir) {
  try {
    const raw = execFileSync4(
      "git",
      ["-C", workingDir, "rev-parse", "--git-path", "logs/HEAD"],
      GIT_EXEC_OPTS
    ).trim();
    if (!raw) return null;
    return isAbsolute2(raw) ? raw : resolve(workingDir, raw);
  } catch {
    return null;
  }
}

// src/lib/agent-report-profile.ts
import { readFileSync as readFileSync10, statSync as statSync7 } from "node:fs";
import { join as join11, resolve as resolve3 } from "node:path";

// ../../node_modules/smol-toml/dist/error.js
function getLineColFromPtr(string, ptr) {
  let lines = string.slice(0, ptr).split(/\r?\n/);
  return [lines.length, lines.pop().length + 1];
}
function makeCodeBlock(string, line, column) {
  let lines = string.split(/\r?\n/);
  let codeblock = "";
  let numberLen = (Math.log10(line + 1) | 0) + 1;
  for (let i = line - 1; i <= line + 1; i++) {
    let l = lines[i - 1];
    if (!l)
      continue;
    codeblock += i.toString().padEnd(numberLen, " ");
    codeblock += ":  ";
    codeblock += l;
    codeblock += "\n";
    if (i === line) {
      codeblock += " ".repeat(numberLen + column + 2);
      codeblock += "^\n";
    }
  }
  return codeblock;
}
var TomlError = class _TomlError extends Error {
  line;
  column;
  codeblock;
  constructor(message, options) {
    const [line, column] = getLineColFromPtr(options.toml, options.ptr);
    const codeblock = makeCodeBlock(options.toml, line, column);
    super(`Invalid TOML document: ${message}

${codeblock}`, options);
    this.line = line;
    this.column = column;
    this.codeblock = codeblock;
  }
  /** @internal */
  static x(message, ctx, ptr) {
    throw new _TomlError(message, { toml: ctx.s, ptr: ptr ?? ctx.p });
  }
};

// ../../node_modules/smol-toml/dist/primitive.js
function parseString(ctx) {
  let startPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p++);
  let first = c;
  let isLiteral = c === 39;
  let isMultiline = c === ctx.s.charCodeAt(ctx.p) && c === ctx.s.charCodeAt(ctx.p + 1);
  if (isMultiline) {
    if ((c = ctx.s.charCodeAt(ctx.p += 2)) === 10)
      ctx.p++;
    else if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)
      ctx.p += 2;
  }
  let parsed = "";
  let sliceStart = ctx.p;
  let state = 0;
  for (; ctx.p < ctx.s.length; ctx.p++) {
    c = ctx.s.charCodeAt(ctx.p);
    if (isMultiline && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)) {
      state = state && 3;
    } else if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in strings", ctx);
    } else if ((!state || state === 3) && c === first && (!isMultiline || ctx.s.charCodeAt(ctx.p + 1) === first && ctx.s.charCodeAt(ctx.p + 2) === first)) {
      if (isMultiline) {
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
      }
      if (!state) {
        let s = ctx.s.slice(sliceStart, ctx.p);
        parsed = parsed ? parsed + s : s;
      }
      ctx.p += isMultiline ? 3 : 1;
      return parsed;
    } else if (!state) {
      if (!isLiteral && c === 92) {
        parsed += ctx.s.slice(sliceStart, sliceStart = ctx.p);
        state = 1;
      }
    } else if (state === 1) {
      if (c === 120 || c === 117 || c === 85) {
        let errPtr = ctx.p++ - 1;
        let value = 0;
        let len = c === 120 ? 2 : c === 117 ? 4 : 8;
        for (let j = 0; j < len; j++, ctx.p++) {
          let hex = ctx.s.charCodeAt(ctx.p);
          let digit = (
            /* 0-9 */
            hex >= 48 && hex <= 57 ? hex - 48 : (
              /* A-F */
              hex >= 65 && hex <= 70 ? hex - 65 + 10 : (
                /* a-f */
                hex >= 97 && hex <= 102 ? hex - 97 + 10 : -1
              )
            )
          );
          if (digit < 0)
            TomlError.x("invalid non-hex character in unicode escape", ctx);
          value = value << 4 | digit;
        }
        if (value < 0 || value > 1114111 || value >= 55296 && value <= 57343) {
          TomlError.x("invalid unicode escape", ctx, errPtr);
        }
        parsed += String.fromCodePoint(value);
        sliceStart = ctx.p--;
        state = 0;
      } else if (isMultiline && (c === 32 || c === 9)) {
        state = 2;
      } else {
        if (c === 98)
          parsed += "\b";
        else if (c === 116)
          parsed += "	";
        else if (c === 110)
          parsed += "\n";
        else if (c === 102)
          parsed += "\f";
        else if (c === 114)
          parsed += "\r";
        else if (c === 101)
          parsed += "\x1B";
        else if (c === 34)
          parsed += '"';
        else if (c === 92)
          parsed += "\\";
        else
          TomlError.x("unrecognised escape sequence", ctx);
        sliceStart = ctx.p + 1;
        state = 0;
      }
    } else if (c !== 32 && c !== 9) {
      if (state === 2)
        TomlError.x("invalid escape: only line-ending whitespace may be escaped", ctx, sliceStart);
      state = !isLiteral && c === 92 ? 1 : 0;
      sliceStart = ctx.p;
    }
  }
  TomlError.x("unfinished string", ctx, startPtr);
}

// ../../node_modules/smol-toml/dist/date.js
var DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})?[Tt ]?(?:(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|z|[-+]\d{2}:\d{2})?$/i;
var TomlDate = class _TomlDate extends Date {
  #hasDate = false;
  #hasTime = false;
  #offset = null;
  constructor(date, fasttype, unsafeDelim) {
    let hasDate = true;
    let hasTime = true;
    let offset = "Z";
    let c;
    if (typeof date === "string") {
      if (fasttype)
        prep: {
          if (fasttype < 3) {
            if (+date.slice(11, 13) > 23) {
              date = "";
              break prep;
            }
            if (fasttype === 2) {
              offset = null;
              date += "Z";
            } else if ((c = date.charCodeAt(date.length - 1)) !== 90 && c !== 122) {
              offset = date.slice(date.length - 6);
            }
            if (unsafeDelim)
              date = date.slice(0, 10) + "T" + date.slice(11);
          } else if (fasttype === 4) {
            date = +date.slice(0, 2) > 23 ? "" : `0000-01-01T${date}Z`;
          }
          hasDate = fasttype !== 4;
          hasTime = fasttype !== 3;
        }
      else {
        let match = date.match(DATE_TIME_RE);
        if (match) {
          if (!match[1]) {
            hasDate = false;
            date = `0000-01-01T${date}`;
          }
          hasTime = !!match[2];
          hasTime && date[10] === " " && (date = date.replace(" ", "T"));
          if (match[2] && +match[2] > 23) {
            date = "";
          } else {
            offset = match[3] || null;
            if (!offset && hasTime)
              date += "Z";
          }
        } else {
          date = "";
        }
      }
    }
    super(date);
    if (!isNaN(this.getTime())) {
      this.#hasDate = hasDate;
      this.#hasTime = hasTime;
      this.#offset = offset;
    }
  }
  isDateTime() {
    return this.#hasDate && this.#hasTime;
  }
  isLocal() {
    return !this.#hasDate || !this.#hasTime || !this.#offset;
  }
  isDate() {
    return this.#hasDate && !this.#hasTime;
  }
  isTime() {
    return this.#hasTime && !this.#hasDate;
  }
  isValid() {
    return this.#hasDate || this.#hasTime;
  }
  toISOString() {
    let iso = super.toISOString();
    if (this.isDate())
      return iso.slice(0, 10);
    if (this.isTime())
      return iso.slice(11, 23);
    if (this.#offset === null)
      return iso.slice(0, -1);
    if (this.#offset === "Z" || this.#offset === "z")
      return iso;
    let offset = +this.#offset.slice(1, 3) * 60 + +this.#offset.slice(4, 6);
    offset = this.#offset[0] === "-" ? offset : -offset;
    let offsetDate = new Date(this.getTime() - offset * 6e4);
    return offsetDate.toISOString().slice(0, -1) + this.#offset;
  }
  static wrapAsOffsetDateTime(jsDate, offset = "Z") {
    let date = new _TomlDate(jsDate);
    date.#offset = offset;
    return date;
  }
  static wrapAsLocalDateTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#offset = null;
    return date;
  }
  static wrapAsLocalDate(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasTime = false;
    date.#offset = null;
    return date;
  }
  static wrapAsLocalTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasDate = false;
    date.#offset = null;
    return date;
  }
};

// ../../node_modules/smol-toml/dist/extract.js
function isDigit(char, base = 10) {
  return base === 16 ? char > 47 && char < 58 || char > 64 && char < 71 || char > 96 && char < 103 : char > 47 && char < 48 + base;
}
function isEndOfValue(char, delim) {
  return char === 32 || char === 9 || char === 10 || char === 13 || // Structure end or next value delimiter
  delim && (char === delim || char === 44) || // Comment
  char === 35;
}
function extractValue(ctx, end) {
  let errPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p);
  if (c === 91 || c === 123) {
    ctx.d-- || TomlError.x("document contains excessively nested structures. aborting.", ctx);
    let value = c === 91 ? parseArray(ctx) : parseInlineTable(ctx);
    ctx.d++;
    return value;
  }
  if (c === 34 || c === 39) {
    return parseString(ctx);
  }
  if (c === 116) {
    if (ctx.s.charCodeAt(++ctx.p) !== 114 || ctx.s.charCodeAt(++ctx.p) !== 117 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, true;
  }
  if (c === 102) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 108 || ctx.s.charCodeAt(++ctx.p) !== 115 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, false;
  }
  if (c === 43 || c === 45) {
    return parseNumber(ctx, ctx.p, ctx.s.charCodeAt(++ctx.p), 44 - c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 4) === 45 && ctx.s.charCodeAt(ctx.p + 7) === 45) {
    return parseDate(ctx, c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 2) === 58) {
    return parseTime(ctx, c, end);
  }
  return parseNumber(ctx, ctx.p, c, 0, end);
}
function parseNumber(ctx, startPtr, startChr, sign2, endChr) {
  let c = startChr;
  let state = 0;
  let hasUnderscores = false;
  if (c === 105) {
    if (ctx.s.charCodeAt(++ctx.p) !== 110 || ctx.s.charCodeAt(++ctx.p) !== 102)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, (sign2 || 1) / 0;
  }
  if (c === 110) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 110)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, NaN;
  }
  if (c === 48) {
    if (++ctx.p >= ctx.s.length || isEndOfValue(c = ctx.s.charCodeAt(ctx.p), endChr))
      return ctx.bi === true ? 0n : 0;
    if (!sign2) {
      if (c === 120)
        return parseIntegerBaseN(ctx, startPtr, 16, endChr);
      else if (c === 98)
        return parseIntegerBaseN(ctx, startPtr, 2, endChr);
      else if (c === 111)
        return parseIntegerBaseN(ctx, startPtr, 8, endChr);
    }
    if (c === 46)
      state = 2;
    else if (c === 101 || c === 69)
      state = 4;
    else
      TomlError.x("illegal leading zero", ctx, startPtr);
  } else if (!isDigit(c))
    TomlError.x("invalid value", ctx, startPtr);
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (!state)
      state = 1;
    if (c === 95) {
      if (!(state & 1))
        TomlError.x("illegal underscore", ctx);
      state += 11;
      hasUnderscores = true;
    } else if (state === 1 && c === 46)
      state = 2;
    else if ((state === 1 || state === 3) && (c === 101 || c === 69))
      state = 4;
    else if (state === 4 && (c === 43 || c === 45)) {
    } else if (!isDigit(c))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (state > 9)
      state -= 11;
    else if (!(state & 1))
      state++;
  }
  if (!state) {
    let val = (startChr - 48) * (sign2 || 1);
    return ctx.bi === true ? BigInt(val) : val;
  }
  if (!(state & 1))
    TomlError.x("unfinished numeric value", ctx, startPtr);
  let str2 = ctx.s.slice(startPtr, ctx.p);
  if (hasUnderscores)
    str2 = str2.replaceAll("_", "");
  return state > 1 ? parseFloat(str2) : parseInteger(ctx, str2, 10, startPtr);
}
function parseIntegerBaseN(ctx, startPtr, base, endChr) {
  let c, underscore = 1;
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (c === 95) {
      if (underscore & 1)
        TomlError.x("illegal underscore", ctx);
      underscore = 3;
    } else if (!isDigit(c, base))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (underscore & 1)
      underscore--;
  }
  if (underscore & 1)
    TomlError.x("unfinished numeric value", ctx);
  let str2 = ctx.s.slice(startPtr + 2, ctx.p);
  if (underscore)
    str2 = str2.replaceAll("_", "");
  return parseInteger(ctx, str2, base, startPtr);
}
function parseInteger(ctx, str2, base, startPtr) {
  if (ctx.bi !== true)
    int: {
      let val = parseInt(str2, base);
      if (!Number.isSafeInteger(val)) {
        if (ctx.bi)
          break int;
        TomlError.x("integer value cannot be represented losslessly", ctx, startPtr);
      }
      return val;
    }
  return base === 10 ? BigInt(str2) : BigInt((base === 2 ? "0b" : base === 8 ? "0o" : "0x") + str2);
}
function parseDate(ctx, c, endChr) {
  let startPtr = ctx.p++, unsafeSeparator;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++))) {
    return parseNumber(ctx, ctx.p = startPtr, c, 0, endChr);
  }
  ctx.p += 5;
  if (!isDigit(ctx.s.charCodeAt(ctx.p++)))
    TomlError.x("invalid date-time: date part is malformed", ctx, startPtr);
  if (ctx.p >= ctx.s.length || ((c = ctx.s.charCodeAt(ctx.p)) !== 32 || (unsafeSeparator = true, !isDigit(ctx.s.charCodeAt(ctx.p + 1)))) && c !== 84 && c !== 116) {
    let t2 = ctx.s.slice(startPtr, ctx.p);
    return readDate(ctx, t2, 3, false, startPtr);
  }
  if (ctx.s.charCodeAt(ctx.p += 3) !== 58)
    TomlError.x("invalid date-time: time part is malformed", ctx, startPtr);
  if (ctx.s.charCodeAt(ctx.p += 3) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  if (c = ctx.s.charCodeAt(ctx.p)) {
    if (c === 90 || c === 122) {
      let t2 = ctx.s.slice(startPtr, ++ctx.p);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, "[+00:00]");
    }
    if (c === 43 || c === 45) {
      let t2 = ctx.s.slice(startPtr, ctx.p += 6);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, !ctx.ld && "[" + ctx.s.slice(ctx.p - 6, ctx.p) + "]");
    }
  }
  let t = ctx.s.slice(startPtr, ctx.p);
  return readDate(ctx, t, 2, unsafeSeparator, startPtr);
}
function parseTime(ctx, c, endChr) {
  let start = ctx.p;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(++ctx.p))) {
    return parseNumber(ctx, --ctx.p, c, 0, endChr);
  }
  if (ctx.s.charCodeAt(ctx.p += 4) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  let t = ctx.s.slice(start, ctx.p);
  return readDate(ctx, t, 4, false, start);
}
function readDate(ctx, str2, type2, unsafeDelim, errPtr, temporalSuffix) {
  if (ctx.ld) {
    let date = new TomlDate(str2, type2, unsafeDelim);
    if (!date.isValid())
      TomlError.x("invalid date", ctx, errPtr);
    return date;
  }
  try {
    if (temporalSuffix)
      str2 += temporalSuffix;
    switch (type2) {
      case 1:
        return Temporal.ZonedDateTime.from(str2);
      case 2:
        return Temporal.PlainDateTime.from(str2);
      case 3:
        return Temporal.PlainDate.from(str2);
      case 4:
        return Temporal.PlainTime.from(str2);
    }
  } catch (e) {
    TomlError.x(e instanceof Error ? e.message : "" + e, ctx, errPtr);
  }
}

// ../../node_modules/smol-toml/dist/util.js
function skipComment(ctx) {
  for (; ctx.p < ctx.s.length; ctx.p++) {
    let c = ctx.s.charCodeAt(ctx.p);
    if (c === 10)
      break;
    if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10) {
      ctx.p++;
      break;
    }
    if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in comments", ctx);
    }
  }
}
function skipVoid(ctx, banNewLines, banComments) {
  let c;
  while (ctx.p < ctx.s.length) {
    while (ctx.p < ctx.s.length && ((c = ctx.s.charCodeAt(ctx.p)) === 32 || c === 9 || !banNewLines && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)))
      ctx.p++;
    if (banComments || c !== 35)
      break;
    skipComment(ctx);
  }
}

// ../../node_modules/smol-toml/dist/struct.js
function parseKey(ctx, end = 61) {
  let startPtr;
  let state = 0;
  let parsed = [];
  let sliceStart;
  let c = ctx.s.charCodeAt(startPtr = ctx.p);
  do {
    if (c === end) {
      if (!state)
        TomlError.x("unexpected end of key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      return ctx.p++, parsed;
    } else if (c === 46) {
      if (!state)
        TomlError.x("illegal empty bare key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      state = 0;
    } else if (!state && (c === 34 || c === 39)) {
      if (c === ctx.s.charCodeAt(ctx.p + 1) && c === ctx.s.charCodeAt(ctx.p + 2))
        TomlError.x("illegal quoted key: multiline strings are not allowed", ctx);
      parsed.push(parseString(ctx));
      state = 2;
      ctx.p--;
    } else if (c === 32 || c === 9) {
      if (state === 1) {
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
        state = 2;
      }
    } else if (state === 2 || c < 48 && c !== 45 || c > 57 && c < 65 || c > 90 && c < 97 && c !== 95 || c > 122) {
      TomlError.x("illegal character in key", ctx);
    } else if (!state) {
      state = 1;
      sliceStart = ctx.p;
    }
  } while (c = ctx.s.charCodeAt(++ctx.p));
  TomlError.x("incomplete key-value: cannot find end of key", ctx, startPtr);
}
function parseInlineTable(ctx) {
  let startPtr = ctx.p++;
  let res = /* @__PURE__ */ Object.create(null);
  let seen = /* @__PURE__ */ new Set();
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 125) {
      ctx.p++;
      return res;
    }
    let k;
    let t = res;
    let hasOwn = false;
    let errPtr = ctx.p;
    let key = parseKey(ctx);
    for (let i = 0; i < key.length; i++) {
      if (i)
        t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      k = key[i];
      if ((hasOwn = Object.hasOwn(t, k)) && (typeof t[k] !== "object" || seen.has(t[k]))) {
        TomlError.x("trying to redefine an already defined value", ctx, errPtr);
      }
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor")) {
        t = ctx.uk !== 1 && TomlError.x("document contains an unsafe property", ctx, errPtr);
        break;
      }
      if (!hasOwn && unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
      }
    }
    if (hasOwn) {
      TomlError.x("trying to redefine an already defined value", ctx, errPtr);
    }
    skipVoid(ctx, true, true);
    let value = extractValue(
      ctx,
      125
      /* } */
    );
    if (t && typeof (t[k] = value) === "object")
      seen.add(value);
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 125) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished table", ctx, startPtr);
}
function parseArray(ctx) {
  let startPtr = ctx.p++;
  let res = [];
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 93) {
      ctx.p++;
      return res;
    }
    res.push(extractValue(
      ctx,
      93
      /* ] */
    ));
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 93) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished array", ctx, startPtr);
}

// ../../node_modules/smol-toml/dist/parse.js
function peekTable(ctx, key, table, meta, type2) {
  let t = table;
  let m = meta;
  let k;
  let hasOwn = false;
  let state;
  for (let i = 0; i < key.length; i++) {
    if (i) {
      t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      m = (state = m[k]).c;
      if (type2 === 0 && (state.t === 1 || state.t === 2)) {
        return null;
      }
      if (state.t === 2) {
        let l = t.length - 1;
        t = t[l];
        m = m[l].c;
      }
    }
    k = key[i];
    if ((hasOwn = Object.hasOwn(t, k)) && m[k]?.t === 0 && m[k]?.d) {
      return null;
    }
    if (!hasOwn) {
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor"))
        return false;
      if (unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
        Object.defineProperty(m, k, { enumerable: true, configurable: true, writable: true });
      }
      m[k] = {
        t: i < key.length - 1 && type2 === 2 ? 3 : type2,
        d: false,
        i: 0,
        c: /* @__PURE__ */ Object.create(null)
      };
    }
  }
  state = m[k];
  if (state.t !== type2 && !(type2 === 1 && state.t === 3)) {
    return null;
  }
  if (type2 === 2) {
    if (!state.d) {
      state.d = true;
      t[k] = [];
    }
    t[k].push(t = /* @__PURE__ */ Object.create(null));
    state.c[state.i++] = state = { t: 1, d: false, i: 0, c: /* @__PURE__ */ Object.create(null) };
  }
  if (state.d) {
    return null;
  }
  state.d = true;
  if (type2 === 1) {
    t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
  } else if (type2 === 0 && hasOwn) {
    return null;
  }
  return [k, t, state.c];
}
function validateTablePeek(ctx, peek, ptr) {
  if (peek === null || ctx.uk === 2)
    TomlError.x(peek === null ? "trying to redefine an already defined table or value" : "document contains an unsafe property", ctx, ptr);
}
function parse(toml, options = {}) {
  let ctx = {
    s: toml,
    p: 0,
    d: options.maxDepth ?? 1e3,
    bi: options.integersAsBigInt ?? false,
    ld: options.useLegacyDate ?? true,
    uk: options.unsafeKeyBehaviour === "throw" ? 2 : options.unsafeKeyBehaviour === "drop" ? 1 : 0
  };
  let res = /* @__PURE__ */ Object.create(null);
  let meta = /* @__PURE__ */ Object.create(null);
  let tmp;
  let skipping = false;
  let tbl = res;
  let m = meta;
  if (toml.charCodeAt(0) === 65279)
    ctx.p++;
  skipVoid(ctx);
  while (ctx.p < toml.length) {
    if (toml.charCodeAt(ctx.p) === 91) {
      let isTableArray = toml.charCodeAt(++ctx.p) === 91;
      tmp = ctx.p += +isTableArray;
      skipping = false;
      let k = parseKey(
        ctx,
        93
        /* ] */
      );
      if (isTableArray) {
        if (toml.charCodeAt(ctx.p) !== 93) {
          TomlError.x("expected end of table array declaration", ctx);
        }
        ctx.p++;
      }
      let p = peekTable(
        ctx,
        k,
        res,
        meta,
        isTableArray ? 2 : 1
        /* Type.EXPLICIT */
      );
      if (!p) {
        validateTablePeek(ctx, p, tmp);
        skipping = true;
      } else {
        m = p[2];
        tbl = p[1];
      }
    } else {
      tmp = ctx.p;
      let k = parseKey(ctx);
      let p = peekTable(
        ctx,
        k,
        tbl,
        m,
        0
        /* Type.DOTTED */
      );
      if (!p && !skipping)
        validateTablePeek(ctx, p, tmp);
      skipVoid(ctx, true, true);
      let v = extractValue(ctx, void 0);
      if (p && !skipping)
        p[1][p[0]] = v;
    }
    skipVoid(ctx, true);
    if (ctx.p < toml.length && (tmp = toml.charCodeAt(ctx.p)) !== 10 && (tmp !== 13 || toml.charCodeAt(ctx.p + 1) !== 10)) {
      TomlError.x("each key-value declaration must be followed by an end-of-line", ctx);
    }
    skipVoid(ctx);
  }
  return res;
}

// ../../node_modules/smol-toml/dist/stringify.js
var HAS_WELLFORMED = !!"".isWellFormed;

// src/lib/plugin-sync.ts
import { readFileSync as readFileSync9 } from "node:fs";
import { dirname as dirname3, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/mcp-inventory.ts
var MAX_CONFIG_BYTES = 4 * 1024 * 1024;

// src/lib/plugin-sync.ts
var PLUGIN_MANIFEST = ".codex-plugin/plugin.json";
function readPluginVersion() {
  try {
    const here = dirname3(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(
      readFileSync9(resolve2(here, "..", "..", PLUGIN_MANIFEST), "utf8")
    );
    return typeof manifest.version === "string" ? manifest.version : "unknown";
  } catch {
    return "unknown";
  }
}

// src/lib/agent-report-profile.ts
var MAX_BYTES = 4 * 1024 * 1024;
var MANAGED_CONFIG_PATHS = {
  darwin: "/etc/codex/managed_config.toml",
  linux: "/etc/codex/managed_config.toml"
};
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readTomlSource(path) {
  if (!path) return null;
  try {
    const stat = statSync7(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return "unreadable";
  } catch (error) {
    return error.code === "ENOENT" ? null : "unreadable";
  }
  try {
    return parse(readFileSync10(path, "utf8"));
  } catch {
    return "unreadable";
  }
}
function userConfigForRepo(config, repoRoot) {
  if (!isRecord2(config) || !isRecord2(config.projects)) return config;
  const { projects: _projects, ...rest } = config;
  const entry = repoRoot ? config.projects[resolve3(repoRoot)] : void 0;
  if (entry === void 0) return rest;
  return { ...rest, projects: { [resolve3(repoRoot)]: entry } };
}
var LAYER_ORDER = [
  "managed_config",
  "project_config",
  "user_config"
];
function layerValue(layer, profileName, key) {
  if (profileName && isRecord2(layer.profiles)) {
    const profile = layer.profiles[profileName];
    if (isRecord2(profile) && profile[key] !== void 0) return profile[key];
  }
  return layer[key];
}
function selectedProfile(sources) {
  for (const name of LAYER_ORDER) {
    const layer = sources[name];
    if (isRecord2(layer) && typeof layer.profile === "string") {
      return layer.profile;
    }
  }
  return null;
}
function firstString(sources, key) {
  const profileName = selectedProfile(sources);
  for (const name of LAYER_ORDER) {
    const layer = sources[name];
    if (!isRecord2(layer)) continue;
    const value = layerValue(layer, profileName, key);
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}
function codexHome(home, env) {
  return env.CODEX_HOME ? env.CODEX_HOME : join11(home, ".codex");
}
var AGENT_REPORT_PROFILE = {
  plugin: "codex",
  framework: "codex",
  binary: "codex",
  readSources({ repoRoot, home, env }) {
    return {
      managed_config: readTomlSource(
        MANAGED_CONFIG_PATHS[process.platform] ?? null
      ),
      user_config: userConfigForRepo(
        readTomlSource(join11(codexHome(home, env), "config.toml")),
        repoRoot
      ),
      project_config: readTomlSource(
        repoRoot ? join11(repoRoot, ".codex", "config.toml") : null
      )
    };
  },
  // Codex writes its own notices into config.toml as the user dismisses them.
  canonicalOptions: {
    user_config: { dropTopLevelKeys: ["notice"] },
    project_config: { dropTopLevelKeys: ["notice"] },
    managed_config: { dropTopLevelKeys: ["notice"] }
  },
  settingsModel(sources) {
    return firstString(sources, "model");
  },
  settingsPermissions(sources) {
    const approval = firstString(sources, "approval_policy");
    const sandbox = firstString(sources, "sandbox_mode");
    if (approval === null && sandbox === null) return null;
    return { mode: null, approval_policy: approval, sandbox_mode: sandbox };
  },
  environmentModel() {
    return null;
  },
  pluginVersion() {
    const version = readPluginVersion();
    return version === "unknown" ? null : version;
  }
};

// src/hooks/post-tool-use-observation.ts
async function runPostToolUse(hookInput) {
  let input = hookInput;
  await recordStructuredEdit(input);
  const isBash = isBashTool(input.toolName);
  const isApplyPatch = input.toolName === "apply_patch";
  if (!isBash && !isApplyPatch) {
    return { decision: "skip" };
  }
  const cmd = input.toolArgs.join(" ");
  const isCommit = isBash && detectGitOps(cmd).has("commit");
  if (isCommit) {
    const cwd = commitWorktree(cmd, input.cwd);
    if (!cwd) return { decision: "skip" };
    if (cwd !== input.cwd) input = { ...input, cwd, remoteUrl: void 0 };
  }
  await captureToolEditsForCommand(input, cmd, isCommit);
  if (!isBash || !isCommit) return { decision: "skip" };
  if (input.localCredentialAvailable === false) return { decision: "skip" };
  const exec = input.execImpl ?? ((c, opts) => execSync(c, { ...opts, encoding: "utf8" }).toString().trim());
  let sha;
  let branch;
  let message;
  try {
    sha = exec("git rev-parse HEAD", { cwd: input.cwd });
    branch = exec("git rev-parse --abbrev-ref HEAD", { cwd: input.cwd });
    message = exec("git log -1 --pretty=%B", { cwd: input.cwd });
  } catch {
    return { decision: "skip" };
  }
  const remoteUrl = input.remoteUrl ?? (() => {
    try {
      return exec("git config --get remote.origin.url", { cwd: input.cwd });
    } catch {
      return null;
    }
  })() ?? null;
  if (!remoteUrl) return { decision: "skip" };
  const canon = canonicalizeGitRemote(remoteUrl);
  if (canon ? canon.isSsh : !grantedGitlabRepository(
    remoteUrl,
    input.reportConfigDir,
    input.agentId
  )) {
    return { decision: "skip" };
  }
  const queue = input.queue ?? new ObservationQueue({ capacity: 100 });
  const baseUrl = input.endpoint.replace(/\/v1\/observations\/?$/, "");
  const observation = canon ? await observeGitOperation(
    {
      operationType: "commit",
      remoteUrl,
      agentId: input.agentId,
      scopedTokenId: input.scopedTokenId,
      clientSessionId: input.clientSessionId,
      branch,
      headSha: sha,
      commitMessage: message
    },
    {
      spellguardBaseUrl: baseUrl,
      agentId: input.agentId,
      agentSecret: input.agentSecret,
      queue
    }
  ) : null;
  await emitRichCommitObservation({
    input,
    exec,
    baseUrl,
    remoteUrl,
    sha,
    branch,
    message
  });
  return { decision: "allow", observation };
}
function tryGitField(exec, cwd, fmt) {
  try {
    return exec(`git log -1 --pretty=tformat:${fmt}`, { cwd }).trim();
  } catch {
    return "";
  }
}
function tryGitFieldOptional(exec, cwd, fmt) {
  const v = tryGitField(exec, cwd, fmt);
  return v.length === 0 ? null : v;
}
async function captureToolEditsForCommand(input, cmd, isCommit) {
  const editsRoot = input.editsRootDir ?? join12(homedir5(), ".spellguard");
  const commandStartedAtMs = consumeBashCommandStart({
    rootDir: editsRoot,
    key: input.toolUseId || input.clientSessionId,
    nowMs: Date.now()
  }) ?? void 0;
  if (detectTreeMaterializingGitOp(cmd)) return;
  const skipCommittedSet = isCommit && (isAmendCommit(cmd) || headHasMultipleParents(input.cwd));
  await captureBashEdits({
    editsRootDir: editsRoot,
    gitRoot: resolveGitRoot(input.cwd),
    sessionId: input.clientSessionId,
    agentId: input.agentId,
    isCommit,
    commandStartedAtMs,
    durationMs: input.durationMs,
    skipCommittedSet
  });
}
function isBashTool(toolName) {
  return toolName === "Bash" || toolName === "bash";
}
function headHasMultipleParents(cwd) {
  try {
    execFileSync5("git", ["rev-parse", "--verify", "--quiet", "HEAD^2"], {
      cwd,
      stdio: ["ignore", "ignore", "ignore"]
    });
    return true;
  } catch {
    return false;
  }
}
async function emitRichCommitObservation(args) {
  const { input, exec, baseUrl, remoteUrl, sha, branch, message } = args;
  try {
    const editStoreRoot = input.editsRootDir ?? join12(homedir5(), ".spellguard");
    const commitStore = openEditStore({ rootDir: editStoreRoot });
    try {
      const gitRoot = resolveGitRoot(input.cwd);
      const parentText = tryGitFieldOptional(exec, input.cwd, "%P");
      const authorEmail = tryGitFieldOptional(exec, input.cwd, "%ae");
      const committerName = tryGitFieldOptional(exec, input.cwd, "%cn");
      const committerEmail = tryGitFieldOptional(exec, input.cwd, "%ce");
      const reflogPath = resolveReflogPath(gitRoot);
      await emitCommitObservation({
        store: commitStore,
        diffProvider: async (s) => gitShowDiff(gitRoot, s),
        fetch,
        apiBase: baseUrl,
        agentId: input.agentId,
        agentSecret: input.agentSecret,
        workingDir: gitRoot,
        remoteUrl,
        commitEvent: {
          sha,
          branch,
          authoredAt: tryGitField(exec, input.cwd, "%aI"),
          authorName: tryGitFieldOptional(exec, input.cwd, "%an"),
          authorEmail,
          committedAt: tryGitFieldOptional(exec, input.cwd, "%cI"),
          committerName,
          committerEmail,
          message,
          parentSha: parentText?.split(" ")[0] ?? null,
          parentShas: parentText?.split(" ").filter((s) => s.length > 0) ?? [],
          workingDir: gitRoot,
          // The reflog line that brought the commit here says whether this
          // machine made it (#2283), read as the commit watcher reads it.
          arrival: commitArrival(
            reflogPath === null ? null : findReflogEntry(reflogPath, sha),
            { authorEmail, committerName, committerEmail }
          )
        },
        sessionContext: {
          sessionId: input.clientSessionId,
          agentId: input.agentId
        },
        plugin: "codex",
        hookStated: input.hookStated,
        configDir: input.reportConfigDir,
        reportProfile: AGENT_REPORT_PROFILE,
        // #2275: the task this session was started for, read now from the
        // session's own environment, so two tasks never share a reference.
        request: {
          context: "session",
          taskId: sessionTaskId(input.env ?? process.env)
        }
      });
    } finally {
      commitStore.close();
    }
  } catch (err) {
    process.stderr.write(
      `[post-tool-use] emitCommitObservation failed: ${err?.message ?? err}
`
    );
  }
}
function gitShowDiff(gitRoot, sha) {
  try {
    const out = execFileSync5("git", ["show", sha], {
      cwd: gitRoot,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
    return parseShowDiff(out);
  } catch {
    return {};
  }
}
async function recordStructuredEdit(input) {
  if (input.toolName !== "Edit" && input.toolName !== "Write") return;
  let editStore;
  try {
    editStore = openEditStore({
      rootDir: input.editsRootDir ?? join12(homedir5(), ".spellguard")
    });
    const workingDir = resolveGitRoot(input.cwd);
    await recordEditFromToolUse({
      store: editStore,
      sessionContext: {
        sessionId: input.clientSessionId,
        agentId: input.agentId,
        workingDir
      },
      toolName: input.toolName,
      toolInput: input.toolInput ?? {}
    });
  } catch (err) {
    console.error("[post-tool-use] edit-store record failed:", err);
  } finally {
    editStore?.close();
  }
}

// src/lib/config-store.ts
import {
  chmodSync as chmodSync4,
  closeSync as closeSync4,
  copyFileSync,
  existsSync as existsSync4,
  constants as fsConstants4,
  fstatSync as fstatSync3,
  fsyncSync as fsyncSync2,
  linkSync as linkSync2,
  lstatSync as lstatSync3,
  mkdirSync as mkdirSync5,
  openSync as openSync4,
  readFileSync as readFileSync11,
  readdirSync as readdirSync3,
  renameSync as renameSync2,
  rmSync as rmSync2,
  statSync as statSync8,
  symlinkSync,
  writeFileSync as writeFileSync3,
  writeSync as writeSync2
} from "node:fs";
import { homedir as homedir6, platform as platform3 } from "node:os";
import { dirname as dirname4, join as join13 } from "node:path";

// src/lib/framework-slug.ts
var FRAMEWORK_SLUG = "codex";

// src/lib/config-store.ts
function spellguardRootDir2() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg ? join13(xdg, "spellguard") : join13(homedir6(), ".config", "spellguard");
}
function defaultConfigDir() {
  return join13(spellguardRootDir2(), FRAMEWORK_SLUG);
}
function defaultConfigPath() {
  return join13(defaultConfigDir(), "config.json");
}
function readPrivateConfigFile2(path) {
  const flags = fsConstants4.O_RDONLY | (platform3() === "win32" ? 0 : fsConstants4.O_NOFOLLOW);
  const fd = openSync4(path, flags);
  try {
    const stat = fstatSync3(fd);
    if (!stat.isFile()) throw new Error("protected config path is not a file");
    if (platform3() !== "win32" && (stat.mode & 63) !== 0) {
      throw new Error("protected config file permissions are too broad");
    }
    return readFileSync11(fd, "utf8");
  } finally {
    closeSync4(fd);
  }
}
function healConfigMode(path, mode) {
  if (mode === 384) return "ok";
  const uid = process.getuid?.();
  let ownerUid;
  try {
    ownerUid = statSync8(path).uid;
  } catch {
    return "unhealable";
  }
  if (uid === void 0 || ownerUid !== uid) return "unhealable";
  try {
    chmodSync4(path, 384);
  } catch {
    return "unhealable";
  }
  try {
    if ((statSync8(path).mode & 511) !== 384) return "unhealable";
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
  if (!existsSync4(path)) return { config: null, reason: "missing" };
  let permissionsHealed = false;
  if (platform3() !== "win32") {
    let mode;
    try {
      mode = statSync8(path).mode & 511;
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
    raw = readFileSync11(path, "utf-8");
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
      const map2 = parsed.githubCredentials;
      if (map2 == null || typeof map2 !== "object" || Array.isArray(map2) || !Object.values(map2).every(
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

// src/lib/daemon-hook-reconcile.ts
import { join as join15 } from "node:path";

// src/lib/daemon-spawn.ts
import {
  execFileSync as execFileSync6,
  spawn
} from "node:child_process";
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import {
  chmodSync as chmodSync5,
  existsSync as existsSync5,
  mkdirSync as mkdirSync6,
  readFileSync as readFileSync12,
  realpathSync as realpathSync3,
  renameSync as renameSync3,
  rmSync as rmSync3,
  unlinkSync as unlinkSync2,
  writeFileSync as writeFileSync4
} from "node:fs";
import { platform as platform4 } from "node:os";
import { basename, dirname as dirname5, join as join14, resolve as resolve4, sep as sep2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var HEALTH_SCHEMA_VERSION = 1;
var DEFAULT_HEARTBEAT_MAX_AGE_MS = 5e3;
var DEFAULT_READINESS_TIMEOUT_MS = 3e3;
var DEFAULT_STOP_TIMEOUT_MS = 1e3;
var RECONCILE_LOCK_TIMEOUT_MS = 4e3;
var DEFAULT_STARTUP_COOLDOWN_MS = 1e4;
var FINALIZATION_RESERVE_MS = 25;
var FORCE_KILL_RESERVE_MS = 25;
var FLOCK_PATHS = ["/usr/bin/flock", "/bin/flock"];
var LOCK_HOLDER_SCRIPT = "process.stdout.write('locked\\n');process.stdin.resume();process.stdin.on('end',()=>process.exit(0));process.stdin.on('error',()=>process.exit(0))";
function agentsDir(configDir) {
  return join14(configDir, "agents");
}
function daemonPidFilePath(configDir, agentId) {
  return join14(agentsDir(configDir), `${agentId}.pid`);
}
function daemonHealthFilePath(configDir, agentId) {
  return join14(agentsDir(configDir), `${agentId}.health.json`);
}
function daemonLockPath(configDir, agentId) {
  return join14(agentsDir(configDir), `${agentId}.reconcile.lock`);
}
function daemonStartupStatePath(configDir, agentId) {
  return join14(agentsDir(configDir), `${agentId}.startup-state.json`);
}
function daemonScriptPath() {
  const here = dirname5(fileURLToPath2(import.meta.url));
  const devPath = join14(
    here,
    "..",
    "..",
    "bin",
    "spellguard-credential-daemon.ts"
  );
  const builtPath = join14(here, "spellguard-credential-daemon.mjs");
  const runningFromDist = here.endsWith(`${sep2}dist${sep2}bin`) || here.endsWith("/dist/bin");
  if (runningFromDist && existsSync5(builtPath)) return realpathSync3(builtPath);
  if (existsSync5(devPath)) return realpathSync3(devPath);
  return resolve4(builtPath);
}
function daemonArtifactId(scriptPath = daemonScriptPath()) {
  const canonicalPath = existsSync5(scriptPath) ? realpathSync3(scriptPath) : resolve4(scriptPath);
  const hash = createHash3("sha256");
  hash.update(canonicalPath);
  hash.update("\0");
  hash.update(readFileSync12(canonicalPath));
  return hash.digest("hex");
}
function readDaemonPid(pidPath) {
  try {
    const raw = readFileSync12(pidPath, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}
function readDaemonHealth(configDir, agentId) {
  try {
    const value = JSON.parse(
      readFileSync12(daemonHealthFilePath(configDir, agentId), "utf8")
    );
    if (!isDaemonHealthRecord(value)) return null;
    return value;
  } catch {
    return null;
  }
}
function isDaemonHealthRecord(value) {
  if (!value || typeof value !== "object") return false;
  const record = value;
  return record.schemaVersion === HEALTH_SCHEMA_VERSION && typeof record.pid === "number" && typeof record.processStartToken === "string" && typeof record.agentId === "string" && typeof record.configDir === "string" && typeof record.scriptPath === "string" && typeof record.artifactId === "string" && typeof record.instanceId === "string" && typeof record.heartbeatAt === "string" && (record.processState === "starting" || record.processState === "ready") && (record.transportState === "connecting" || record.transportState === "connected" || record.transportState === "error") && (record.credentialState === "missing" || record.credentialState === "valid" || record.credentialState === "near_expiry" || record.credentialState === "refresh_pending" || record.credentialState === "expired" || record.credentialState === "revoked");
}
function readStartupAttempt(configDir, agentId) {
  try {
    const value = JSON.parse(
      readFileSync12(daemonStartupStatePath(configDir, agentId), "utf8")
    );
    if (!value || typeof value !== "object") return null;
    const record = value;
    if (record.schemaVersion !== 1 || typeof record.artifactId !== "string" || typeof record.retryAfter !== "string") {
      return null;
    }
    if (record.kind === "failure" && record.reason === "startup_failed" && typeof record.failedAt === "string") {
      return {
        schemaVersion: 1,
        kind: "failure",
        artifactId: record.artifactId,
        failedAt: record.failedAt,
        retryAfter: record.retryAfter,
        reason: "startup_failed"
      };
    }
    if (record.kind === "pending" && Number.isInteger(record.pid) && typeof record.pid === "number" && record.pid > 1 && typeof record.observedAt === "string") {
      return {
        schemaVersion: 1,
        kind: "pending",
        artifactId: record.artifactId,
        pid: record.pid,
        observedAt: record.observedAt,
        retryAfter: record.retryAfter
      };
    }
    return null;
  } catch {
    return null;
  }
}
function writeStartupAttempt(configDir, agentId, record) {
  const path = daemonStartupStatePath(configDir, agentId);
  const tempPath = `${path}.${randomUUID2()}.tmp`;
  writeFileSync4(tempPath, `${JSON.stringify(record)}
`, { mode: 384 });
  chmodSync5(tempPath, 384);
  renameSync3(tempPath, path);
}
function clearStartupAttempt(configDir, agentId) {
  rmSync3(daemonStartupStatePath(configDir, agentId), { force: true });
}
function activeStartupAttempt(configDir, agentId, artifactId) {
  const record = readStartupAttempt(configDir, agentId);
  if (record?.artifactId !== artifactId) return null;
  const retryAfter = Date.parse(record.retryAfter);
  return Number.isFinite(retryAfter) && retryAfter > Date.now() ? record : null;
}
async function ensureCredentialDaemonRunning(args) {
  const { config } = args;
  if (!config.agentSecret || !config.agentId) {
    return { daemon: "skipped", reason: "missing_credentials" };
  }
  const configDir = resolve4(args.configDir ?? defaultConfigDir());
  const deadlineAtMs = args.deadlineAtMs ?? Date.now() + (args.reconcileTimeoutMs ?? RECONCILE_LOCK_TIMEOUT_MS) + (args.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS) + (args.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS);
  const scopedArgs = { ...args, configDir, deadlineAtMs };
  if (remainingMs(deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  mkdirSync6(agentsDir(configDir), { recursive: true, mode: 448 });
  if (platform4() === "darwin") {
    return reconcileUnderLock(scopedArgs, { isHeld: () => true }, false);
  }
  if (platform4() !== "linux") {
    return { daemon: "unavailable", reason: "unsupported_platform" };
  }
  const lock = await acquireReconcileLock(
    daemonLockPath(configDir, config.agentId),
    Math.min(
      deadlineAtMs - FINALIZATION_RESERVE_MS,
      Date.now() + (args.reconcileTimeoutMs ?? RECONCILE_LOCK_TIMEOUT_MS)
    )
  );
  if (!lock) {
    return {
      daemon: "unavailable",
      reason: remainingMs(deadlineAtMs) <= FINALIZATION_RESERVE_MS ? "deadline_exhausted" : "reconcile_busy"
    };
  }
  try {
    return await reconcileUnderLock(scopedArgs, lock, true);
  } finally {
    lock.release();
  }
}
async function reconcileUnderLock(args, permit, allowSafeReplacement) {
  if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  const scriptPath = daemonScriptPath();
  const artifactId = daemonArtifactId(scriptPath);
  const classification = classifyDaemon({
    agentId: args.config.agentId,
    configDir: args.configDir,
    scriptPath,
    artifactId,
    heartbeatMaxAgeMs: args.heartbeatMaxAgeMs ?? DEFAULT_HEARTBEAT_MAX_AGE_MS
  });
  if (classification.kind === "current" && classification.health) {
    if (allowSafeReplacement && permit.isHeld() && remainingMs(args.deadlineAtMs) > FINALIZATION_RESERVE_MS) {
      clearStartupAttempt(args.configDir, args.config.agentId);
    }
    return resultFromHealth("already-running", classification.health);
  }
  if (classification.kind === "starting" && classification.health) {
    if (allowSafeReplacement && permit.isHeld() && remainingMs(args.deadlineAtMs) > FINALIZATION_RESERVE_MS) {
      clearStartupAttempt(args.configDir, args.config.agentId);
    }
    return {
      daemon: "starting",
      pid: classification.health.pid,
      transport: classification.health.transportState,
      credentialState: classification.health.credentialState
    };
  }
  if (!allowSafeReplacement && classification.kind !== "missing" && classification.kind !== "dead") {
    return {
      daemon: "unavailable",
      reason: "unsupported_safe_replacement",
      pid: classification.pid,
      detail: "this platform leaves a live non-current daemon untouched because serialized safe replacement is unavailable"
    };
  }
  if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  const startupAttempt = allowSafeReplacement ? activeStartupAttempt(args.configDir, args.config.agentId, artifactId) : null;
  if (startupAttempt) {
    return {
      daemon: "unavailable",
      reason: "startup_cooldown",
      ...startupAttempt.kind === "pending" ? { pid: startupAttempt.pid } : {},
      detail: startupAttempt.kind === "pending" ? `the previous daemon start is still pending; retry after ${startupAttempt.retryAfter}` : `daemon startup failed; retry after ${startupAttempt.retryAfter}`
    };
  }
  if (classification.kind === "unverifiable") {
    return {
      daemon: "unavailable",
      reason: "foreign_or_unverifiable",
      pid: classification.pid,
      detail: "a live daemon-like process could not be tied to this config root"
    };
  }
  if (classification.kind === "foreign") {
    if (!permit.isHeld()) return reconcileLockLost();
    if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
      return deadlineExhausted();
    }
    if (classification.pid && !unlinkPidIfUnchanged(
      daemonPidFilePath(args.configDir, args.config.agentId),
      classification.pid
    )) {
      return {
        daemon: "unavailable",
        reason: "foreign_or_unverifiable",
        pid: classification.pid,
        detail: "daemon PID record changed during reconciliation"
      };
    }
  }
  let replacement;
  if ((classification.kind === "obsolete" || classification.kind === "unhealthy") && classification.pid && classification.snapshot) {
    const stopped = await stopOwnedProcess({
      snapshot: classification.snapshot,
      agentId: args.config.agentId,
      configDir: args.configDir,
      instanceId: classification.health?.instanceId,
      deadlineAtMs: Math.min(
        args.deadlineAtMs - FINALIZATION_RESERVE_MS,
        Date.now() + (args.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS)
      ),
      canMutate: permit.isHeld
    });
    if (!stopped) {
      return {
        daemon: "unavailable",
        reason: remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS ? "deadline_exhausted" : "stop_failed",
        pid: classification.pid
      };
    }
    replacement = { pid: classification.pid, reason: classification.kind };
  }
  if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  if (!permit.isHeld()) return reconcileLockLost();
  removeStaleArtifacts(args.configDir, args.config.agentId);
  const instanceId = randomUUID2();
  const spawnFn = args.spawnDaemon ?? defaultSpawnDaemon;
  const childEnv = { ...process.env };
  if (scriptPath.endsWith(".ts")) {
    childEnv.NODE_OPTIONS = [process.env.NODE_OPTIONS, "--import tsx"].filter(Boolean).join(" ");
  }
  if (!permit.isHeld()) return reconcileLockLost();
  if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  const child = spawnFn(
    process.execPath,
    [
      scriptPath,
      args.config.agentId,
      "--config-dir",
      args.configDir,
      "--instance-id",
      instanceId,
      "--artifact-id",
      artifactId,
      ...args.cwd ? ["--cwd", args.cwd] : []
    ],
    { detached: true, stdio: "ignore", env: childEnv }
  );
  if (!child) return { daemon: "spawned" };
  if (!permit.isHeld()) return reconcileLockLost();
  const cooldownMs = Math.max(
    0,
    args.startupCooldownMs ?? DEFAULT_STARTUP_COOLDOWN_MS
  );
  if (allowSafeReplacement && child.pid) {
    const observedAt = /* @__PURE__ */ new Date();
    writeStartupAttempt(args.configDir, args.config.agentId, {
      schemaVersion: 1,
      kind: "pending",
      artifactId,
      pid: child.pid,
      observedAt: observedAt.toISOString(),
      retryAfter: new Date(observedAt.getTime() + cooldownMs).toISOString()
    });
  }
  if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  const readiness = await waitForReadiness({
    child,
    agentId: args.config.agentId,
    configDir: args.configDir,
    instanceId,
    artifactId,
    deadlineAtMs: Math.min(
      args.deadlineAtMs - FINALIZATION_RESERVE_MS,
      Date.now() + (args.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS)
    )
  });
  if (!permit.isHeld()) return reconcileLockLost();
  if (remainingMs(args.deadlineAtMs) <= FINALIZATION_RESERVE_MS) {
    return deadlineExhausted();
  }
  if (readiness.kind === "failed") {
    const now = /* @__PURE__ */ new Date();
    const retryAfter = new Date(now.getTime() + cooldownMs).toISOString();
    if (allowSafeReplacement && readiness.reason === "startup_failed") {
      writeStartupAttempt(args.configDir, args.config.agentId, {
        schemaVersion: 1,
        kind: "failure",
        artifactId,
        failedAt: now.toISOString(),
        retryAfter,
        reason: "startup_failed"
      });
    }
    return {
      daemon: "unavailable",
      reason: readiness.reason,
      pid: child.pid,
      exitCode: readiness.exitCode,
      signal: readiness.signal
    };
  }
  if (allowSafeReplacement) {
    clearStartupAttempt(args.configDir, args.config.agentId);
  }
  if (readiness.kind === "starting") {
    return {
      daemon: "starting",
      pid: readiness.health.pid,
      transport: readiness.health.transportState,
      credentialState: readiness.health.credentialState
    };
  }
  if (replacement) {
    return {
      daemon: "restarted",
      pid: readiness.health.pid,
      replacedPid: replacement.pid,
      reason: replacement.reason,
      state: "ready",
      transport: readiness.health.transportState,
      credentialState: readiness.health.credentialState
    };
  }
  return resultFromHealth("spawned", readiness.health);
}
function deadlineExhausted() {
  return { daemon: "unavailable", reason: "deadline_exhausted" };
}
function reconcileLockLost() {
  return {
    daemon: "unavailable",
    reason: "reconcile_busy",
    detail: "the reconciliation lock holder exited before completion"
  };
}
function resultFromHealth(daemon, health) {
  const shared = {
    pid: health.pid,
    state: "ready",
    transport: health.transportState,
    credentialState: health.credentialState
  };
  return daemon === "already-running" ? { daemon: "already-running", ...shared } : { daemon: "spawned", ...shared };
}
function classifyDaemon(args) {
  const pidPath = daemonPidFilePath(args.configDir, args.agentId);
  const pid = readDaemonPid(pidPath);
  if (!pid) return { kind: existsSync5(pidPath) ? "dead" : "missing" };
  if (!processExists(pid)) return { kind: "dead", pid };
  const snapshot = readProcessSnapshot(pid);
  if (!snapshot) return { kind: "unverifiable", pid };
  const health = readDaemonHealth(args.configDir, args.agentId);
  const ownership = daemonProcessOwnership(
    snapshot,
    args.agentId,
    args.configDir,
    health
  );
  if (ownership !== "owned") {
    return {
      kind: ownership,
      pid,
      snapshot,
      health: health ?? void 0
    };
  }
  if (!health || health.pid !== pid) {
    return { kind: "unhealthy", pid, snapshot, health: health ?? void 0 };
  }
  if (health.artifactId !== args.artifactId || resolve4(health.scriptPath) !== resolve4(args.scriptPath)) {
    return { kind: "obsolete", pid, snapshot, health };
  }
  const heartbeatAge = Date.now() - Date.parse(health.heartbeatAt);
  if (health.processState === "starting" && Number.isFinite(heartbeatAge) && heartbeatAge <= args.heartbeatMaxAgeMs && health.processStartToken === snapshot.startToken) {
    return { kind: "starting", pid, snapshot, health };
  }
  if (health.processState !== "ready" || !Number.isFinite(heartbeatAge) || heartbeatAge > args.heartbeatMaxAgeMs || health.processStartToken !== snapshot.startToken) {
    return { kind: "unhealthy", pid, snapshot, health };
  }
  return { kind: "current", pid, snapshot, health };
}
function processExists(pid) {
  if (platform4() === "linux") {
    try {
      const stat = readFileSync12(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen >= 0) {
        const state = stat.slice(closeParen + 2).trim().split(/\s+/, 1)[0];
        if (state === "Z") return false;
      }
    } catch {
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}
function readProcessSnapshot(pid) {
  if (!processExists(pid)) return null;
  if (platform4() === "linux") {
    try {
      const stat = readFileSync12(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen < 0) return null;
      const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
      const startToken = fields[19];
      if (!startToken) return null;
      const argv = readFileSync12(`/proc/${pid}/cmdline`).toString("utf8").split("\0").filter(Boolean);
      const environment = Object.fromEntries(
        readFileSync12(`/proc/${pid}/environ`).toString("utf8").split("\0").filter(Boolean).map((entry) => {
          const index = entry.indexOf("=");
          return index < 0 ? [entry, ""] : [entry.slice(0, index), entry.slice(index + 1)];
        })
      );
      return {
        pid,
        startToken,
        argv,
        commandLine: argv.join(" "),
        environment
      };
    } catch {
      return null;
    }
  }
  if (platform4() === "darwin") {
    try {
      const startToken = execFileSync6(
        "ps",
        ["-p", String(pid), "-o", "lstart="],
        { encoding: "utf8" }
      ).trim();
      const commandLine = execFileSync6(
        "ps",
        ["-ww", "-p", String(pid), "-o", "command="],
        { encoding: "utf8" }
      ).trim();
      return {
        pid,
        startToken,
        argv: parseObservedCommandLine(commandLine),
        commandLine,
        environment: null
      };
    } catch {
      return null;
    }
  }
  return null;
}
function parseObservedCommandLine(commandLine) {
  if (!commandLine || /["'\\]/.test(commandLine)) return [];
  return commandLine.split(/\s+/);
}
function daemonProcessOwnership(snapshot, agentId, configDir, health) {
  if (health) {
    if (health.pid !== snapshot.pid || health.processStartToken !== snapshot.startToken || health.agentId !== agentId || resolve4(health.configDir) !== resolve4(configDir)) {
      return "foreign";
    }
  }
  if (snapshot.argv.length === 0 || !snapshot.commandLine) {
    return "unverifiable";
  }
  const scriptIndex = snapshot.argv.findIndex(
    (arg) => /^spellguard-credential-daemon\.(?:mjs|ts)$/.test(basename(arg))
  );
  if (scriptIndex < 0 || snapshot.argv[scriptIndex + 1] !== agentId) {
    return "foreign";
  }
  const configuredRoot = flagValue(snapshot.argv, "--config-dir");
  if (configuredRoot) {
    return resolve4(configuredRoot) === resolve4(configDir) ? "owned" : "foreign";
  }
  const environmentRoot = defaultConfigDirFromEnvironment(snapshot.environment);
  if (!environmentRoot) return "unverifiable";
  return resolve4(environmentRoot) === resolve4(configDir) ? "owned" : "foreign";
}
function defaultConfigDirFromEnvironment(environment) {
  if (!environment) return null;
  if (environment.XDG_CONFIG_HOME) {
    return join14(environment.XDG_CONFIG_HOME, "spellguard", "codex");
  }
  const home = environment.HOME;
  return home ? join14(home, ".config", "spellguard", "codex") : null;
}
function flagValue(argv, flag) {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : null;
}
async function stopOwnedProcess(args) {
  if (remainingMs(args.deadlineAtMs) <= 0 || !args.canMutate() || !sameOwnedProcess(args) || remainingMs(args.deadlineAtMs) <= 0) {
    return false;
  }
  try {
    process.kill(args.snapshot.pid, "SIGTERM");
  } catch {
    return !processExists(args.snapshot.pid);
  }
  const gracefulDeadlineAtMs = Math.max(
    Date.now(),
    args.deadlineAtMs - FORCE_KILL_RESERVE_MS
  );
  if (await waitForProcessExit(args.snapshot.pid, gracefulDeadlineAtMs))
    return true;
  if (remainingMs(args.deadlineAtMs) <= 0 || !args.canMutate() || !sameOwnedProcess(args) || remainingMs(args.deadlineAtMs) <= 0) {
    return false;
  }
  try {
    process.kill(args.snapshot.pid, "SIGKILL");
  } catch {
    return !processExists(args.snapshot.pid);
  }
  return waitForProcessExit(args.snapshot.pid, args.deadlineAtMs);
}
function sameOwnedProcess(args) {
  const current = readProcessSnapshot(args.snapshot.pid);
  if (!current || current.startToken !== args.snapshot.startToken) return false;
  const health = readDaemonHealth(args.configDir, args.agentId);
  if (args.instanceId && health && health.instanceId !== args.instanceId) {
    return false;
  }
  return daemonProcessOwnership(current, args.agentId, args.configDir, health) === "owned";
}
async function waitForProcessExit(pid, deadlineAtMs) {
  while (remainingMs(deadlineAtMs) > 0) {
    if (!processExists(pid)) return true;
    await delay(Math.min(25, remainingMs(deadlineAtMs)));
  }
  return !processExists(pid);
}
function unlinkPidIfUnchanged(path, expectedPid) {
  if (readDaemonPid(path) !== expectedPid) return false;
  try {
    unlinkSync2(path);
    return true;
  } catch {
    return !existsSync5(path);
  }
}
function removeStaleArtifacts(configDir, agentId) {
  rmSync3(daemonPidFilePath(configDir, agentId), { force: true });
  rmSync3(daemonHealthFilePath(configDir, agentId), { force: true });
}
async function waitForReadiness(args) {
  while (remainingMs(args.deadlineAtMs) > 0) {
    const health2 = readDaemonHealth(args.configDir, args.agentId);
    if (health2?.instanceId === args.instanceId && health2.artifactId === args.artifactId && health2.processState === "ready") {
      return { kind: "ready", health: health2 };
    }
    if (args.child.exitCode !== null || args.child.signalCode !== null) {
      return {
        kind: "failed",
        reason: "startup_failed",
        exitCode: args.child.exitCode,
        signal: args.child.signalCode
      };
    }
    await delay(Math.min(25, remainingMs(args.deadlineAtMs)));
  }
  const health = readDaemonHealth(args.configDir, args.agentId);
  if (health?.instanceId === args.instanceId && health.artifactId === args.artifactId && health.processState === "starting" && processExists(health.pid)) {
    return { kind: "starting", health };
  }
  return {
    kind: "failed",
    reason: "readiness_timeout",
    exitCode: args.child.exitCode,
    signal: args.child.signalCode
  };
}
async function acquireReconcileLock(path, deadlineAtMs) {
  const timeoutMs = remainingMs(deadlineAtMs);
  if (timeoutMs <= 0) return null;
  const flockPath = FLOCK_PATHS.find((candidate) => existsSync5(candidate));
  if (!flockPath) return null;
  writeFileSync4(path, "", { flag: "a", mode: 384 });
  chmodSync5(path, 384);
  const child = spawn(
    flockPath,
    [
      "--wait",
      String(Math.max(timeoutMs, 1) / 1e3),
      "--no-fork",
      path,
      process.execPath,
      "-e",
      LOCK_HOLDER_SCRIPT
    ],
    { stdio: ["pipe", "pipe", "ignore"] }
  );
  return waitForLockHolder(child, deadlineAtMs);
}
async function waitForLockHolder(child, deadlineAtMs) {
  return new Promise((resolveLock) => {
    let settled = false;
    let held = false;
    let output = "";
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveLock(result);
    };
    const fail = () => {
      held = false;
      child.stdin?.end();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      finish(null);
    };
    const timer = setTimeout(fail, remainingMs(deadlineAtMs));
    child.once("error", fail);
    child.stdin?.once("error", fail);
    child.once("exit", () => {
      held = false;
      finish(null);
    });
    child.stdout?.on("data", (chunk) => {
      output += chunk.toString();
      if (!output.includes("locked\n")) return;
      held = true;
      finish({
        isHeld: () => held && child.exitCode === null && child.signalCode === null,
        release: () => {
          if (!held) return;
          held = false;
          if (child.stdin?.writable) {
            child.stdin.end();
          } else if (child.exitCode === null && child.signalCode === null) {
            child.kill("SIGTERM");
          }
        }
      });
    });
  });
}
function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}
function remainingMs(deadlineAtMs) {
  return Math.max(0, deadlineAtMs - Date.now());
}
function defaultSpawnDaemon(execPath, args, opts) {
  const child = spawn(execPath, args, opts);
  child.unref();
  return child;
}

// src/lib/daemon-hook-reconcile.ts
var ACTIVE_HOOK_DEADLINE_MS = 750;
async function reconcileDaemonForActiveHook(args) {
  const configDir = args.configDir ?? defaultConfigDir();
  if ((args.isManagedBox ?? isManagedBox)()) {
    return { daemon: "skipped", reason: "managed_box" };
  }
  const result = readConfig(join15(configDir, "config.json"));
  if (!result.config) {
    return { daemon: "skipped", reason: "missing_credentials" };
  }
  const deadlineAtMs = Date.now() + ACTIVE_HOOK_DEADLINE_MS;
  return ensureCredentialDaemonRunning({
    config: result.config,
    configDir,
    cwd: args.cwd,
    deadlineAtMs,
    readinessTimeoutMs: ACTIVE_HOOK_DEADLINE_MS,
    stopTimeoutMs: ACTIVE_HOOK_DEADLINE_MS,
    reconcileTimeoutMs: ACTIVE_HOOK_DEADLINE_MS
  });
}

// src/lib/hook-payload-adapter.ts
import { execSync as execSync2 } from "node:child_process";
import { resolve as resolve5 } from "node:path";

// src/lib/github-grant-generation.ts
import {
  accessSync as accessSync2,
  closeSync as closeSync5,
  constants as fsConstants5,
  fstatSync as fstatSync4,
  lstatSync as lstatSync4,
  openSync as openSync5,
  readFileSync as readFileSync13,
  readSync as readSync2,
  readlinkSync as readlinkSync2,
  statSync as statSync9
} from "node:fs";
import { basename as basename2, dirname as dirname6, join as join16 } from "node:path";
var UUID_PATTERN2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
var CURRENT_TARGET_PATTERN2 = /^generations\/(\d+)-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
function isRecord3(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function protectedArtifactSize2(path) {
  const flags = fsConstants5.O_RDONLY | (process.platform === "win32" ? 0 : fsConstants5.O_NOFOLLOW);
  try {
    const fd = openSync5(path, flags);
    try {
      const stat = fstatSync4(fd);
      if (!stat.isFile()) return null;
      if (process.platform !== "win32" && (stat.mode & 63) !== 0)
        return null;
      return stat.size;
    } finally {
      closeSync5(fd);
    }
  } catch {
    return null;
  }
}
function tokenArtifactIsUsable2(path) {
  const size = protectedArtifactSize2(path);
  return size !== null && size > 1;
}
function freezeGeneration2(root, afterReadlink) {
  const current = join16(root, "current");
  try {
    if (!lstatSync4(current).isSymbolicLink()) return { state: "unavailable" };
  } catch (error) {
    return error.code === "ENOENT" ? { state: "absent" } : { state: "unavailable" };
  }
  try {
    const target = readlinkSync2(current);
    const match = CURRENT_TARGET_PATTERN2.exec(target);
    if (!match) return { state: "unavailable" };
    const generations = join16(root, "generations");
    const generation = join16(root, target);
    const generationsStat = lstatSync4(generations);
    const generationStat = lstatSync4(generation);
    if (generationsStat.isSymbolicLink() || !generationsStat.isDirectory() || generationStat.isSymbolicLink() || !generationStat.isDirectory()) {
      return { state: "unavailable" };
    }
    afterReadlink?.();
    return {
      state: "selected",
      path: generation,
      revision: match[1],
      deliveryId: match[2]
    };
  } catch {
    return { state: "unavailable" };
  }
}
function selectFrozenGeneration2(configDir, afterReadlink) {
  const framework = freezeGeneration2(
    join16(configDir, "github-grants"),
    afterReadlink
  );
  if (framework.state !== "absent") return framework;
  return freezeGeneration2(
    join16(dirname6(configDir), "github-grants"),
    afterReadlink
  );
}
function parseGenerationHeader2(state, manifest, frozen) {
  if (!isRecord3(state) || state.protocolVersion !== 5) return null;
  if (state.deliveryId !== frozen.deliveryId) return null;
  if (state.grantSetRevision !== frozen.revision) return null;
  if (!Array.isArray(state.grants) || !manifest.endsWith("\n")) return null;
  const body = manifest.slice(0, -1);
  const lines = body === "" ? [] : body.split("\n");
  if (lines.length !== state.grants.length) return null;
  return { grants: state.grants, lines };
}
function managedGrant2(raw) {
  return {
    grantId: raw.grantId,
    agentId: raw.agentId,
    owner: raw.owner,
    // Go's managed writer omits both when empty (omitempty), so a missing
    // value and '' mean the same thing: host github.com, prefix = owner.
    host: raw.host === void 0 || raw.host === "" ? "github.com" : raw.host,
    pathPrefix: raw.pathPrefix === void 0 ? "" : raw.pathPrefix,
    mode: raw.mode,
    repositories: raw.repositoryNames,
    scopedTokenId: raw.scopedTokenId,
    expiresAt: raw.expiresAt
  };
}
function frameworkGrant2(raw) {
  if (raw.provider !== "github" && raw.provider !== "gitlab" || raw.status !== "valid") {
    return null;
  }
  const scope = isRecord3(raw.scope) ? raw.scope : {};
  if (raw.provider === "gitlab") {
    if (typeof raw.host !== "string" || typeof raw.path_prefix !== "string") {
      return null;
    }
    const host = raw.host.toLowerCase();
    const pathPrefix = raw.path_prefix.toLowerCase();
    return {
      grantId: raw.grant_id,
      agentId: raw.agent_id,
      owner: gitRoutingKey(host, pathPrefix),
      host,
      pathPrefix,
      mode: scope.mode,
      repositories: scope.repository_names,
      scopedTokenId: raw.scoped_token_id,
      expiresAt: raw.expires_at
    };
  }
  return {
    grantId: raw.grant_id,
    agentId: raw.agent_id,
    owner: raw.github_org_login,
    // Descriptor grants for GitHub use github.com; prefix is the lowercase login.
    host: "github.com",
    pathPrefix: "",
    mode: scope.mode,
    repositories: scope.repository_names,
    scopedTokenId: raw.scoped_token_id,
    expiresAt: raw.expires_at
  };
}
function validNormalizedGrant2(grant, allowExpired = false) {
  if (!UUID_PATTERN2.test(grant.grantId) || !UUID_PATTERN2.test(grant.agentId)) {
    return false;
  }
  if (typeof grant.owner !== "string" || !grant.owner || grant.owner.trim() !== grant.owner)
    return false;
  if (typeof grant.host !== "string" || typeof grant.pathPrefix !== "string" || !isGrantHost(grant.host) || grant.host === "gist.github.com") {
    return false;
  }
  if (!grant.scopedTokenId.trim() || !Number.isFinite(Date.parse(grant.expiresAt))) {
    return false;
  }
  const github = grant.host === "github.com";
  if (github) {
    grant.owner = grant.owner.toLowerCase();
    if (!isPathSegment(grant.owner)) return false;
    if (grant.pathPrefix === "") grant.pathPrefix = grant.owner;
    if (grant.pathPrefix !== grant.owner) return false;
  } else {
    if (grant.pathPrefix === "") grant.pathPrefix = grant.owner;
    if (!isPathPrefix(grant.pathPrefix)) return false;
    if (grant.owner !== gitRoutingKey(grant.host, grant.pathPrefix)) {
      return false;
    }
  }
  if (!allowExpired && Date.parse(grant.expiresAt) <= Date.now()) return false;
  if (grant.mode === "all") {
    if (grant.repositories !== void 0 && (!Array.isArray(grant.repositories) || grant.repositories.length > 0)) {
      return false;
    }
    grant.repositories = [];
    return true;
  }
  if (grant.mode !== "selected" || !Array.isArray(grant.repositories)) {
    return false;
  }
  if (grant.repositories.length === 0) return false;
  const repositories = /* @__PURE__ */ new Set();
  for (const repo of grant.repositories) {
    if (typeof repo !== "string" || repo !== repo.toLowerCase()) return false;
    if (github) {
      const [owner, name, ...extra] = repo.split("/");
      if (owner !== grant.owner || !name || extra.length > 0) return false;
    } else {
      if (!repo.startsWith(`${grant.pathPrefix}/`)) return false;
      const rest = repo.slice(grant.pathPrefix.length + 1);
      if (!rest.split("/").every(isPathSegment)) return false;
    }
    if (repositories.has(repo)) return false;
    repositories.add(repo);
  }
  if (repositories.size !== grant.repositories.length) {
    return false;
  }
  return true;
}
function normalizeGrant2(raw, revision, allowExpired = false) {
  if (!isRecord3(raw)) return null;
  const managed = typeof raw.grantId === "string";
  if (!managed && raw.grant_set_revision !== revision) return null;
  const grant = managed ? managedGrant2(raw) : frameworkGrant2(raw);
  if (!grant || !validNormalizedGrant2(grant, allowExpired)) return null;
  return grant;
}
function matchManifestGrant2(generationPath, fields, grant, seen) {
  let host;
  let pathPrefix;
  if (fields.length === 5) {
    host = "github.com";
    pathPrefix = fields[0];
  } else if (fields.length === 7) {
    host = fields[5];
    pathPrefix = fields[6];
    if (fields[0] !== gitRoutingKey(host, pathPrefix)) return null;
  } else {
    return null;
  }
  if (host !== grant.host || pathPrefix !== grant.pathPrefix) return null;
  const [owner, grantId, tokenRelative, mode, repositories] = fields;
  if (seen.has(grantId) || grantId !== grant.grantId) return null;
  if (owner !== grant.owner || mode !== grant.mode) return null;
  if (repositories !== grant.repositories.join(",")) return null;
  if (tokenRelative !== `tokens/${grantId}`) return null;
  if (!tokenArtifactIsUsable2(join16(generationPath, tokenRelative))) return null;
  seen.add(grantId);
  return grant;
}
function resolveFromGeneration2(frozen, state, manifest, remote, agentId) {
  const header = parseGenerationHeader2(state, manifest, frozen);
  if (!header) return { state: "unavailable" };
  const seen = /* @__PURE__ */ new Set();
  const seenOwners = /* @__PURE__ */ new Set();
  const pathSegments = remote.path.split("/").length;
  let selected;
  let selectedDepth = 0;
  for (let index = 0; index < header.lines.length; index++) {
    const fields = header.lines[index].split("	");
    const grant = normalizeGrant2(header.grants[index], frozen.revision, true);
    if (!grant || grant.agentId !== agentId || seenOwners.has(grant.owner)) {
      return { state: "unavailable" };
    }
    const matched = matchManifestGrant2(frozen.path, fields, grant, seen);
    if (!matched) return { state: "unavailable" };
    seenOwners.add(grant.owner);
    const depth = matched.pathPrefix.split("/").length;
    const covers = matched.host === remote.host && remote.path.startsWith(`${matched.pathPrefix}/`) && (matched.host !== "github.com" || pathSegments === 2) && (matched.mode === "all" || matched.repositories.includes(remote.path));
    if (covers && depth > selectedDepth) {
      selected = matched;
      selectedDepth = depth;
    }
  }
  if (!selected) return { state: "unavailable" };
  return {
    state: Date.parse(selected.expiresAt) <= Date.now() ? "expired" : "available",
    scopedTokenId: selected.scopedTokenId,
    expiresAt: selected.expiresAt
  };
}
function resolveActiveGithubGrantCredential2(configDir, remoteUrl, agentId, options = {}) {
  const selected = selectFrozenGeneration2(
    configDir,
    options.afterCurrentReadlink
  );
  if (selected.state !== "selected") return selected;
  const remote = remoteUrl ? parseGitRemote(remoteUrl) : null;
  if (!remote) return { state: "unattributed" };
  let manifest = null;
  try {
    manifest = readPrivateConfigFile2(join16(selected.path, "manifest.tsv"));
  } catch {
    manifest = null;
  }
  if (remote.host !== "github.com" && (manifest === null || !manifestGrantHosts2(manifest).has(remote.host))) {
    return { state: "unattributed" };
  }
  if (manifest === null) return { state: "unavailable" };
  try {
    const state = JSON.parse(
      readPrivateConfigFile2(join16(selected.path, "state.json"))
    );
    return resolveFromGeneration2(selected, state, manifest, remote, agentId);
  } catch {
    return { state: "unavailable" };
  }
}
function manifestGrantHosts2(manifest) {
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
function newestCompanion(configDir) {
  const candidates = [
    join16(configDir, "git-tokens"),
    join16(dirname6(configDir), "git-tokens")
  ];
  const readable = candidates.flatMap((path) => {
    try {
      accessSync2(path, fsConstants5.R_OK);
      const stat = statSync9(path);
      return [{ path, size: stat.size, mtime: stat.mtimeMs }];
    } catch {
      return [];
    }
  });
  readable.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
  const selected = readable[0];
  return selected ? { path: selected.path, size: selected.size } : null;
}
function companionContainsCredential(companion, key, expectedToken) {
  const keyBytes = Buffer.from(key, "utf8");
  const tokenBytes = Buffer.from(expectedToken, "utf8");
  const chunk = Buffer.allocUnsafe(4096);
  let fd;
  let keyOffset = 0;
  let keyMatches = true;
  let afterTab = false;
  let tokenOffset = 0;
  let tokenMatches = true;
  const matches = () => keyMatches && afterTab && tokenMatches && tokenOffset === tokenBytes.length && tokenOffset > 0;
  try {
    fd = openSync5(companion.path, fsConstants5.O_RDONLY);
    for (let count = readSync2(fd, chunk, 0, chunk.length, null); count > 0; ) {
      for (let index = 0; index < count; index++) {
        const byte = chunk[index];
        if (byte === 10) {
          if (matches()) return true;
          keyOffset = 0;
          keyMatches = true;
          afterTab = false;
          tokenOffset = 0;
          tokenMatches = true;
        } else if (!afterTab && byte === 9) {
          afterTab = true;
          keyMatches = keyMatches && keyOffset === keyBytes.length;
        } else if (!afterTab) {
          keyMatches = keyMatches && keyOffset < keyBytes.length && byte === keyBytes[keyOffset];
          keyOffset++;
        } else {
          tokenMatches = tokenMatches && tokenOffset < tokenBytes.length && byte === tokenBytes[tokenOffset];
          tokenOffset++;
        }
      }
      chunk.fill(0, 0, count);
      count = readSync2(fd, chunk, 0, chunk.length, null);
    }
    return matches();
  } catch {
    return false;
  } finally {
    keyBytes.fill(0);
    tokenBytes.fill(0);
    chunk.fill(0);
    if (fd !== void 0) closeSync5(fd);
  }
}
function resolveLegacyGithubCredential(config, configDir, remoteUrl) {
  if (config.revoked) return { state: "unavailable" };
  if (!remoteUrl) return { state: "unattributed" };
  const remote = canonicalizeGitRemote(remoteUrl);
  if (!remote) return { state: "unattributed" };
  const companion = newestCompanion(configDir);
  if (config.githubCredentials !== void 0) {
    const entry = config.githubCredentials[remote.owner];
    if (!companion || !entry?.scopedToken || !companionContainsCredential(companion, remote.owner, entry.scopedToken))
      return { state: "unavailable" };
    if (!entry || entry.revoked || !entry.scopedTokenId)
      return { state: "unavailable" };
    if (!Number.isFinite(Date.parse(entry.expiresAt)) || Date.parse(entry.expiresAt) <= Date.now()) {
      return { state: "unavailable" };
    }
    return {
      state: "available",
      scopedTokenId: entry.scopedTokenId,
      expiresAt: entry.expiresAt
    };
  }
  if (companion !== null && !companionContainsCredential(companion, "*", config.scopedToken ?? "") || !config.scopedTokenId || !config.scopedToken)
    return { state: "unavailable" };
  if (config.expiresAt !== void 0 && (!Number.isFinite(Date.parse(config.expiresAt)) || Date.parse(config.expiresAt) <= Date.now())) {
    return { state: "unavailable" };
  }
  return {
    state: "available",
    scopedTokenId: config.scopedTokenId,
    expiresAt: config.expiresAt
  };
}

// src/lib/hook-payload-adapter.ts
function resolveOneRemote(config, configDir, remoteUrl) {
  const v5 = resolveActiveGithubGrantCredential2(
    configDir,
    remoteUrl,
    config.agentId
  );
  if (v5.state === "available" || v5.state === "expired") {
    return { state: v5.state, scopedTokenId: v5.scopedTokenId };
  }
  if (v5.state !== "absent") return { state: v5.state, scopedTokenId: "" };
  const v4 = resolveLegacyGithubCredential(config, configDir, remoteUrl);
  return v4.state === "available" ? { state: "available", scopedTokenId: v4.scopedTokenId } : { state: "absent", scopedTokenId: "" };
}
function blocks(state) {
  return state === "absent" || state === "unavailable" || state === "unattributed";
}
function resolveGithubCredential(config, configDir, targets, remoteUrl) {
  if (config.revoked) return { state: "unavailable", scopedTokenId: "" };
  if (targets.state === "unattributed") {
    return { state: "unattributed", scopedTokenId: "" };
  }
  const remotes = targets.state === "resolved" ? targets.remoteUrls : remoteUrl ? [remoteUrl] : [];
  if (remotes.length === 0) return { state: "unattributed", scopedTokenId: "" };
  const resolved = remotes.map(
    (url) => resolveOneRemote(config, configDir, url)
  );
  const blocking = resolved.find((entry) => blocks(entry.state));
  if (blocking) return { state: blocking.state, scopedTokenId: "" };
  return resolved[0];
}
function executionDirectoryMissing(toolName, toolArgs, hasExecutionCwd, sessionCwd) {
  if (!commandMutatesGithub(toolArgs)) return false;
  const risk = powerShellRisk(toolName, toolArgs);
  if (risk === "git-environment") return true;
  if (hasExecutionCwd && risk === "none") return false;
  return !hasExplicitGithubMutationTarget(toolArgs, sessionCwd);
}
function adaptHookPayload(payload, opts = {}) {
  const reader = opts.readConfigImpl ?? readConfig;
  const { config } = reader();
  if (!config) return null;
  const toolName = payload.tool_name ?? "";
  const sessionCwd = payload.cwd ?? process.cwd();
  const toolInput = payload.tool_input ?? {};
  const executionDirectory = shellExecutionDirectoryOf(toolInput);
  const hasExecutionCwd = executionDirectory.kind === "named";
  const cwd = executionDirectory.kind === "named" ? resolve5(sessionCwd, executionDirectory.path) : sessionCwd;
  const shell = readShellCommand(toolName, toolInput);
  const toolArgs = commandArgForTool(toolName, toolInput, shell);
  const exec = opts.execImpl ?? ((c, o) => execSync2(c, o).toString());
  const missingExecutionCwd = executionDirectoryMissing(
    toolName,
    toolArgs,
    hasExecutionCwd,
    sessionCwd
  );
  const attribution = missingExecutionCwd ? void 0 : attributeCommandGithubTargets(toolName, toolArgs, cwd, exec);
  const remoteUrl = attribution?.remoteUrl;
  const configDir = opts.configDir ?? defaultConfigDir();
  const credential = attribution ? resolveGithubCredential(config, configDir, attribution.targets, remoteUrl) : { state: "unattributed", scopedTokenId: "" };
  const pushes = attribution?.pushes?.map((push) => ({
    ...push,
    credentialState: config.revoked ? "unavailable" : resolveOneRemote(config, configDir, push.remoteUrl).state
  }));
  const localCredentialAvailable = !blocks(credential.state);
  const baseUrl = config.spellguardBaseUrl.replace(/\/$/, "");
  return {
    toolName,
    toolArgs,
    cwd,
    remoteUrl,
    agentId: config.agentId,
    scopedTokenId: credential.scopedTokenId,
    localCredentialAvailable,
    localConfigRevoked: Boolean(config.revoked),
    githubCredentialState: credential.state,
    githubTargetReason: attribution?.targets.state === "unattributed" ? attribution.targets.reason : missingExecutionCwd ? "Codex did not supply the command execution directory" : void 0,
    githubTargetContext: missingExecutionCwd ? "execution-directory-missing" : "resolved",
    unreadableShellCommand: shell.kind === "unreadable" ? shell.message : void 0,
    githubPushes: pushes && pushes.length > 0 ? pushes : void 0,
    agentSecret: config.agentSecret,
    clientSessionId: payload.session_id ?? "",
    endpoint: `${baseUrl}/v1/observations`,
    toolInput,
    durationMs: typeof payload.duration_ms === "number" ? payload.duration_ms : void 0,
    toolUseId: typeof payload.tool_use_id === "string" ? payload.tool_use_id : void 0,
    pluginConfig: config
  };
}
function commandArgForTool(toolName, toolInput, shell) {
  if (toolName === "apply_patch") {
    return typeof toolInput.command === "string" ? [toolInput.command] : [];
  }
  return shell.kind === "command" ? [shell.command] : [];
}

// src/lib/push-secret-scan.ts
import {
  closeSync as closeSync6,
  mkdirSync as mkdirSync7,
  openSync as openSync6,
  readFileSync as readFileSync14,
  readdirSync as readdirSync4,
  renameSync as renameSync4,
  unlinkSync as unlinkSync3,
  writeSync as writeSync3
} from "node:fs";
import { join as join17 } from "node:path";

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

// ../secret-scan/src/git/diff-parser.ts
var COMMIT_FORMAT = "%x00SGCOMMIT %H %P";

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

// src/lib/push-secret-scan.ts
var SPOOL_FLUSH_MAX = 50;
var SPOOL_FLUSH_BUDGET_MS = 1e3;
var SPOOL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var SPOOL_DIR = "secret-scan-outbox";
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
function removeQuietly2(path) {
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
  const dir = join17(deps.configDir ?? defaultConfigDir(), SPOOL_DIR);
  let names;
  try {
    names = readdirSync4(dir).filter((name) => name.endsWith(".json"));
  } catch {
    return result;
  }
  const started = deps.now?.() ?? Date.now();
  const deadline = started + SPOOL_FLUSH_BUDGET_MS;
  let attempts = 0;
  for (const name of names.sort()) {
    const path = join17(dir, name);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync14(path, "utf8"));
    } catch {
      removeQuietly2(path);
      result.dropped += 1;
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      removeQuietly2(path);
      result.dropped += 1;
      continue;
    }
    const entry = parsed;
    const created = typeof entry.created_at === "string" ? Date.parse(entry.created_at) : Number.NaN;
    if (entry.version !== 1 || !Number.isFinite(created) || started - created > SPOOL_MAX_AGE_MS) {
      removeQuietly2(path);
      result.dropped += 1;
      continue;
    }
    if (entry.base_url !== deps.baseUrl || entry.agent_id !== deps.agentId) {
      result.kept += 1;
      continue;
    }
    const body = parseSpooledBody(entry);
    if (body === null) {
      removeQuietly2(path);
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
    removeQuietly2(path);
    if (outcome === "sent") result.sent += 1;
    else result.dropped += 1;
  }
  return result;
}
var flushSecretScanSpool = flushReportOutbox;

// bin/run-post-tool-use.ts
async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  try {
    const payload = stdin ? JSON.parse(stdin) : {};
    const adapted = adaptHookPayload(payload);
    if (!adapted) {
      if (process.env.SPELLGUARD_HOOK_TRACE) {
        process.stderr.write("[trace] adapter returned null\n");
      }
      process.stdout.write("{}\n");
      return;
    }
    if (process.env.SPELLGUARD_HOOK_TRACE) {
      process.stderr.write(
        `[trace] adapted: toolName=${adapted.toolName} cwd=${adapted.cwd} agent=${adapted.agentId.slice(0, 8)} endpoint=${adapted.endpoint} remoteUrl=${adapted.remoteUrl}
`
      );
    }
    try {
      const daemon = await reconcileDaemonForActiveHook({ cwd: adapted.cwd });
      if (process.env.SPELLGUARD_HOOK_TRACE) {
        process.stderr.write(
          `[trace] post-tool daemon reconciliation: ${JSON.stringify(daemon)}
`
        );
      }
    } catch (error) {
      if (process.env.SPELLGUARD_HOOK_TRACE) {
        process.stderr.write(
          `[trace] post-tool daemon reconciliation failed: ${String(error)}
`
        );
      }
    }
    const result = await runPostToolUse({
      ...adapted,
      hookStated: hookStatedValues(payload),
      reportConfigDir: defaultConfigDir()
    });
    if (adapted.githubPushes?.length) {
      await flushSecretScanSpool({
        baseUrl: adapted.endpoint.replace(/\/v1\/observations\/?$/, ""),
        agentId: adapted.agentId,
        agentSecret: adapted.agentSecret
      }).catch(() => null);
    }
    if (process.env.SPELLGUARD_HOOK_TRACE) {
      process.stderr.write(
        `[trace] runPostToolUse result: ${JSON.stringify(result).slice(0, 200)}
`
      );
    }
    process.stdout.write("{}\n");
  } catch (err) {
    process.stderr.write(
      `hook-post-tool-use failed: ${err?.message ?? err}
`
    );
    process.stdout.write("{}\n");
    process.exit(0);
  }
}
main();
/*! Bundled license information:

smol-toml/dist/error.js:
smol-toml/dist/primitive.js:
smol-toml/dist/date.js:
smol-toml/dist/extract.js:
smol-toml/dist/util.js:
smol-toml/dist/struct.js:
smol-toml/dist/parse.js:
smol-toml/dist/stringify.js:
smol-toml/dist/index.js:
  (*!
   * Copyright (c) Squirrel Chat et al., All rights reserved.
   * SPDX-License-Identifier: BSD-3-Clause
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   *
   * 1. Redistributions of source code must retain the above copyright notice, this
   *    list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the
   *    documentation and/or other materials provided with the distribution.
   * 3. Neither the name of the copyright holder nor the names of its contributors
   *    may be used to endorse or promote products derived from this software without
   *    specific prior written permission.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
   * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
   * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
   * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
   * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
   * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
   * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
   * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
   * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
   * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
   *)
*/
