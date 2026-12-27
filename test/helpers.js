const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {Buffer} = require('buffer');
const AnyList = require('../lib');

const EMAIL = 'test@example.com';
const PASSWORD = 'correct horse battery staple';

/**
 * Silence the library's logging for one test. The mocks are restored
 * automatically, and are returned so that calls can be inspected.
 */
function muteConsole(t) {
	return {
		info: t.mock.method(console, 'info', () => {}),
		error: t.mock.method(console, 'error', () => {}),
	};
}

/**
 * Create a temp directory that is removed after the test.
 */
function createTemporaryDirectory(t) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anylist-test-'));
	t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
	return directory;
}

/**
 * Create a client whose requests all go to `prefixUrl`.
 * Credentials are not persisted unless a file is given, so that tests never
 * fall back to ~/.anylist_credentials.
 */
function createClient({prefixUrl, password = PASSWORD, credentialsFile = null}) {
	const any = new AnyList({email: EMAIL, password, credentialsFile});
	any.authClient = any.authClient.extend({prefixUrl});
	any.client = any.client.extend({prefixUrl});
	return any;
}

/**
 * Start a local server. `routes` maps a path to a handler that receives
 * the recorded request and returns `{status, json}`.
 */
async function startServer(t, routes) {
	const requests = [];

	const server = http.createServer((request, response) => {
		const chunks = [];
		request.on('data', chunk => chunks.push(chunk));
		request.on('end', () => {
			const recorded = {
				path: request.url,
				headers: request.headers,
				body: Buffer.concat(chunks).toString(),
			};
			requests.push(recorded);

			const route = routes[request.url];
			const {status = 200, json = {}} = route ? route(recorded) : {status: 404};
			response.writeHead(status, {'content-type': 'application/json'});
			response.end(JSON.stringify(json));
		});
	});

	await new Promise(resolve => {
		server.listen(0, '127.0.0.1', resolve);
	});
	t.after(() => new Promise(resolve => {
		server.close(resolve);
		server.closeAllConnections();
	}));

	return {
		prefixUrl: `http://127.0.0.1:${server.address().port}`,
		requests,
		paths: () => requests.map(request => request.path),
	};
}

/**
 * Get a local URL that refuses connections, by closing a server that
 * was just listening on it.
 */
async function getUnreachableUrl() {
	const server = http.createServer();
	await new Promise(resolve => {
		server.listen(0, '127.0.0.1', resolve);
	});
	const {port} = server.address();
	await new Promise(resolve => {
		server.close(resolve);
	});
	return `http://127.0.0.1:${port}`;
}

module.exports = {
	EMAIL,
	PASSWORD,
	muteConsole,
	createTemporaryDirectory,
	createClient,
	startServer,
	getUnreachableUrl,
};
