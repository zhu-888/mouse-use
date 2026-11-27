import {createInterface} from 'node:readline';

// Opens one task-scoped process on its first command; send and await one request at a time.
export function streamClient(s) {
  let child, lines, exited, fatal, readyMs;
  async function nextReply() {
    let timer;
    try {
      const {done, value} = await Promise.race([
        lines.next(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Stream reply timed out')), 16000);
        }),
      ]);
      if (done) throw new Error('Stream ended before a reply');
      return JSON.parse(value);
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    get readyMs() { return readyMs; },
    async command(...args) {
      if (fatal) throw fatal;
      let reply;
      try {
        if (!child) {
          const started = performance.now();
          child = s.spawnClient('stream');
          exited = new Promise(resolve => child.once('close', resolve));
          child.on('error', error => { fatal = error; });
          child.stdin.on('error', error => { fatal = error; });
          lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
          const hello = await nextReply();
          if (hello.ready !== true || typeof hello.session !== 'string' || !hello.session)
            throw new Error('Invalid stream ready acknowledgement');
          readyMs = performance.now() - started;
        }
        await new Promise((resolve, reject) => child.stdin.write(JSON.stringify(args) + '\n',
          error => error ? reject(error) : resolve()));
        reply = await nextReply();
        if (typeof reply?.ok !== 'boolean') throw new Error('Invalid stream command reply');
      } catch (error) {
        fatal = error;
        child?.kill();
        throw error;
      }
      if (!reply.ok) throw new Error(reply.error || 'Stream command failed');
      return reply.result;
    },
    async close() {
      if (!child) return;
      child.stdin.end();
      const killTimer = setTimeout(() => child.kill('SIGKILL'), 3000);
      try { return await exited; } finally { clearTimeout(killTimer); }
    },
  };
}
