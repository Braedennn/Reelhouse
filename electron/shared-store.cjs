const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const STORE_CHANNEL = 'reelhouse-store';
const MAX_KEY_LENGTH = 128;
const MAX_VALUE_BYTES = 16 * 1024 * 1024;

function validateKey(key) {
  if (
    typeof key !== 'string' ||
    key.length > MAX_KEY_LENGTH ||
    !/^reelhouse\.[a-z][a-z0-9.-]*$/.test(key)
  ) {
    throw new TypeError('Invalid Reelhouse storage key');
  }
}

function validateValue(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_VALUE_BYTES) {
    throw new TypeError('Invalid Reelhouse storage value');
  }
}

function renameReplacing(temporary, file) {
  // Windows can transiently reject a replacement while another process is
  // renaming the same file. Retry that race without ever removing the old value.
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(temporary, file);
      return;
    } catch (error) {
      const transient = error && ['EPERM', 'EACCES', 'EBUSY'].includes(error.code);
      if (process.platform !== 'win32' || !transient || attempt >= 100) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1 + Math.floor(Math.random() * 4));
    }
  }
}

function createSharedStore(directory) {
  function fileFor(key) {
    // Hashing keeps even malformed future keys from becoming file paths.
    const digest = crypto.createHash('sha256').update(key, 'utf8').digest('hex');
    return path.join(directory, `${digest}.json`);
  }

  function stageAndPublish(file, value, publish) {
    const temporary = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let descriptor;
    try {
      descriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(descriptor, value, { encoding: 'utf8' });
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      return publish(temporary);
    } finally {
      if (descriptor !== undefined) {
        try {
          fs.closeSync(descriptor);
        } catch {
          // The original error is more useful than a cleanup failure.
        }
      }
      try {
        fs.unlinkSync(temporary);
      } catch {
        // A successful rename/link has already consumed the temporary name.
      }
    }
  }

  return {
    getItem(key) {
      validateKey(key);
      try {
        return fs.readFileSync(fileFor(key), 'utf8');
      } catch (error) {
        if (error && error.code === 'ENOENT') return null;
        throw error;
      }
    },

    setItem(key, value) {
      validateKey(key);
      validateValue(value);
      fs.mkdirSync(directory, { recursive: true });
      const file = fileFor(key);
      stageAndPublish(file, value, (temporary) => {
        // A same-directory rename publishes the complete value atomically.
        renameReplacing(temporary, file);
        return true;
      });
      return true;
    },

    migrate(key, value) {
      validateKey(key);
      validateValue(value);
      fs.mkdirSync(directory, { recursive: true });
      const file = fileFor(key);
      return stageAndPublish(file, value, (temporary) => {
        try {
          // A hard link publishes completely, but unlike rename cannot replace
          // a value another app has already written.
          fs.linkSync(temporary, file);
          return true;
        } catch (error) {
          if (error && error.code === 'EEXIST') return false;
          throw error;
        }
      });
    },

    removeItem(key) {
      validateKey(key);
      try {
        fs.unlinkSync(fileFor(key));
        return true;
      } catch (error) {
        if (error && error.code === 'ENOENT') return false;
        throw error;
      }
    },
  };
}

function registerSharedStore(ipcMain, appData, authorize) {
  if (typeof appData !== 'string' || appData.length === 0) {
    throw new TypeError('Electron appData path is required');
  }

  const store = createSharedStore(path.join(appData, 'Reelhouse', 'storage'));
  ipcMain.on(STORE_CHANNEL, (event, request) => {
    if (authorize && !authorize(event)) {
      event.returnValue = { ok: false };
      return;
    }
    try {
      if (!request || typeof request !== 'object' || Array.isArray(request)) {
        throw new TypeError('Invalid storage request');
      }

      let value;
      switch (request.operation) {
        case 'get':
          value = store.getItem(request.key);
          break;
        case 'set':
          value = store.setItem(request.key, request.value);
          break;
        case 'migrate':
          value = store.migrate(request.key, request.value);
          break;
        case 'remove':
          value = store.removeItem(request.key);
          break;
        default:
          throw new TypeError('Unknown storage operation');
      }
      event.returnValue = { ok: true, value };
    } catch {
      event.returnValue = { ok: false };
    }
  });
  return store;
}

module.exports = { STORE_CHANNEL, createSharedStore, registerSharedStore };
