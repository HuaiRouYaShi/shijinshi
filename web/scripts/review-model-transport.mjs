import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';

// The caller's AbortSignal covers headers and body. Do not add an unrelated
// short headers deadline to long model inference or follow credential redirects.
export function reviewModelFetch(url, init, requestImpl) {
  const target = new URL(url);
  if (init.method !== 'POST' || init.redirect !== 'error' || !(init.signal instanceof AbortSignal)
    || target.username || target.password || target.search || target.hash
    || (target.protocol !== 'https:' && !(target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)))) throw Error('Invalid bounded review transport.');
  const request = requestImpl || (target.protocol === 'https:' ? httpsRequest : httpRequest);
  return new Promise((resolve, reject) => {
    const client = request(target, { method: 'POST', headers: { ...init.headers, 'Accept-Encoding': 'identity' },
      signal: init.signal, agent: false, rejectUnauthorized: true }, response => {
      try {
        const headers = new Headers();
        for (let i = 0; i < response.rawHeaders.length; i += 2) headers.append(response.rawHeaders[i], response.rawHeaders[i + 1]);
        resolve(new Response(Readable.toWeb(response), { status: response.statusCode, statusText: response.statusMessage, headers }));
      } catch (error) { response.destroy(); reject(error); }
    });
    client.setTimeout(0); client.once('error', reject); client.end(init.body);
  });
}
