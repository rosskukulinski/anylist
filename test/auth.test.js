const assert = require('node:assert/strict');
const {test} = require('node:test');
const {
	EMAIL,
	PASSWORD,
	muteConsole,
	createClient,
	startServer,
	getUnreachableUrl,
} = require('./helpers');

const DATA_PATH = '/data/user-data/get';
const TOKEN_PATH = '/auth/token';
const REFRESH_PATH = '/auth/token/refresh';

const tokens = name => ({
	json: {access_token: `${name}-access`, refresh_token: `${name}-refresh`}, // eslint-disable-line camelcase
});

// Accepts only the given access token, like the real data endpoints
const requireToken = token => ({headers}) =>
	headers.authorization === `Bearer ${token}` ? {json: {ok: true}} : {status: 401};

function createLoggedInClient(prefixUrl) {
	const any = createClient({prefixUrl});
	any.clientId = 'client-id';
	any.accessToken = 'old-access';
	any.refreshToken = 'old-refresh';
	return any;
}

test('client surfaces ECONNREFUSED when the server is unreachable', async t => {
	muteConsole(t);
	const any = createLoggedInClient(await getUnreachableUrl());

	await assert.rejects(any.client.post('data/user-data/get'), {code: 'ECONNREFUSED'});
});

test('_refreshTokens surfaces ECONNREFUSED without trying the password', async t => {
	muteConsole(t);
	const any = createLoggedInClient(await getUnreachableUrl());
	const fetchTokens = t.mock.method(any, '_fetchTokens');

	await assert.rejects(any._refreshTokens(), {code: 'ECONNREFUSED'});

	assert.equal(fetchTokens.mock.callCount(), 0);
	assert.equal(any.accessToken, 'old-access');
	assert.equal(any.refreshToken, 'old-refresh');
});

test('client still logs the status code of HTTP errors', async t => {
	const {error} = muteConsole(t);
	const {prefixUrl} = await startServer(t, {[DATA_PATH]: () => ({status: 500})});
	const any = createLoggedInClient(prefixUrl);

	await assert.rejects(any.client.post('data/user-data/get'), {name: 'HTTPError'});

	assert.match(error.mock.calls[0].arguments[0], /\/data\/user-data\/get returned uncaught status code 500/);
});

test('a 401 refreshes the tokens and retries with the new one', async t => {
	muteConsole(t);
	const server = await startServer(t, {
		[DATA_PATH]: requireToken('new-access'),
		[REFRESH_PATH]: () => tokens('new'),
	});
	const any = createLoggedInClient(server.prefixUrl);

	const response = await any.client.post('data/user-data/get');

	assert.equal(response.statusCode, 200);
	assert.deepEqual(server.paths(), [DATA_PATH, REFRESH_PATH, DATA_PATH]);
	const [first, refresh, retry] = server.requests;
	assert.equal(first.headers.authorization, 'Bearer old-access');
	assert.match(refresh.body, /name="refresh_token"\r\n\r\nold-refresh\r\n/);
	assert.equal(retry.headers.authorization, 'Bearer new-access');
	assert.equal(retry.headers['x-anyleaf-client-identifier'], 'client-id');
	assert.equal(any.accessToken, 'new-access');
	assert.equal(any.refreshToken, 'new-refresh');
});

test('a 401 from the refresh endpoint falls back to email and password', async t => {
	muteConsole(t);
	const server = await startServer(t, {
		[DATA_PATH]: requireToken('password-access'),
		[REFRESH_PATH]: () => ({status: 401}),
		[TOKEN_PATH]: () => tokens('password'),
	});
	const any = createLoggedInClient(server.prefixUrl);

	const response = await any.client.post('data/user-data/get');

	assert.equal(response.statusCode, 200);
	assert.deepEqual(server.paths(), [DATA_PATH, REFRESH_PATH, TOKEN_PATH, DATA_PATH]);
	const {body} = server.requests[2];
	assert.ok(body.includes(`name="email"\r\n\r\n${EMAIL}\r\n`));
	assert.ok(body.includes(`name="password"\r\n\r\n${PASSWORD}\r\n`));
	assert.equal(any.accessToken, 'password-access');
	assert.equal(any.refreshToken, 'password-refresh');
});

test('other HTTP errors from the refresh endpoint are passed on without trying the password', async t => {
	muteConsole(t);
	const server = await startServer(t, {
		[REFRESH_PATH]: () => ({status: 503}),
		[TOKEN_PATH]: () => tokens('password'),
	});
	const any = createLoggedInClient(server.prefixUrl);

	await assert.rejects(any._refreshTokens(), error => error.response.statusCode === 503);

	assert.deepEqual(server.paths(), [REFRESH_PATH]);
	assert.equal(any.accessToken, 'old-access');
});

test('a network error while refreshing reaches the caller of the original request', async t => {
	muteConsole(t);
	const server = await startServer(t, {[DATA_PATH]: () => ({status: 401})});
	const any = createLoggedInClient(server.prefixUrl);
	any.authClient = any.authClient.extend({prefixUrl: await getUnreachableUrl()});

	await assert.rejects(any.client.post('data/user-data/get'), /ECONNREFUSED/);

	assert.deepEqual(server.paths(), [DATA_PATH]);
});
