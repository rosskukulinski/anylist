const assert = require('node:assert/strict');
const process = require('node:process');
const {test} = require('node:test');
const {setImmediate} = require('node:timers/promises');
const {
	muteConsole,
	createClient,
	startServer,
	getUnreachableUrl,
} = require('./helpers');

const REFRESH_PATH = '/auth/token/refresh';

/**
 * Set up the websocket and its listeners without connecting to anylist.com:
 * reconnecting-websocket opens its first socket asynchronously, and doesn't
 * if it was closed before that.
 */
function createClientWithWebSocket(prefixUrl) {
	const any = createClient({prefixUrl});
	any.clientId = 'client-id';
	any.accessToken = 'old-access';
	any.refreshToken = 'old-refresh';
	any._setupWebSocket();
	any.ws.close();
	return any;
}

// The token that the next connection attempt will send
const getWebSocketToken = any => any.ws._options.WebSocket.token;

/**
 * Fire the websocket's `error` event and wait for the listener to finish.
 * Returns the unhandled rejections it caused.
 */
async function fireError(t, any) {
	const rejections = [];
	const onRejection = error => rejections.push(error);
	process.on('unhandledRejection', onRejection);
	t.after(() => process.off('unhandledRejection', onRejection));

	const refreshTokens = t.mock.method(any, '_refreshTokens');
	any.ws.dispatchEvent({type: 'error', message: 'socket hang up'});
	assert.equal(refreshTokens.mock.callCount(), 1);
	await Promise.allSettled([refreshTokens.mock.calls[0].result]);
	// Unhandled rejections are reported once the microtask queue is empty
	await setImmediate();

	return rejections;
}

test('a websocket error while the server is unreachable is logged and keeps the tokens', async t => {
	const {error} = muteConsole(t);
	const any = createClientWithWebSocket(await getUnreachableUrl());

	assert.deepEqual(await fireError(t, any), []);

	const logs = error.mock.calls.map(call => call.arguments[0]);
	assert.equal(logs[0], 'Disconnected from websocket: socket hang up');
	assert.match(logs.at(-1), /^Failed to refresh access token.*ECONNREFUSED/);
	assert.equal(any.accessToken, 'old-access');
	assert.equal(any.refreshToken, 'old-refresh');
	assert.equal(getWebSocketToken(any), 'old-access');
});

test('a websocket error refreshes the token used to reconnect', async t => {
	muteConsole(t);
	const server = await startServer(t, {
		[REFRESH_PATH]: () => ({
			json: {access_token: 'new-access', refresh_token: 'new-refresh'}, // eslint-disable-line camelcase
		}),
	});
	const any = createClientWithWebSocket(server.prefixUrl);
	assert.equal(getWebSocketToken(any), 'old-access');

	assert.deepEqual(await fireError(t, any), []);

	assert.deepEqual(server.paths(), [REFRESH_PATH]);
	assert.equal(any.accessToken, 'new-access');
	assert.equal(getWebSocketToken(any), 'new-access');
});
