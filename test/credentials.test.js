const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {Buffer} = require('buffer');
const {test} = require('node:test');
const fc = require('fast-check');
const {
	PASSWORD,
	muteConsole,
	createTemporaryDirectory,
	createClient,
	startServer,
} = require('./helpers');

const NUM_RUNS = 300;
const UNUSED_URL = 'http://127.0.0.1:1';

const SAVED = {clientId: 'client-id', accessToken: 'access', refreshToken: 'refresh'};
const EMPTY = {clientId: undefined, accessToken: undefined, refreshToken: undefined};

const readState = ({clientId, accessToken, refreshToken}) => ({clientId, accessToken, refreshToken});

const createOfflineClient = options => createClient({prefixUrl: UNUSED_URL, ...options});

async function saveCredentials(t) {
	const credentialsFile = path.join(createTemporaryDirectory(t), 'credentials');
	await Object.assign(createOfflineClient({credentialsFile}), SAVED)._storeCredentials();
	return credentialsFile;
}

test('login fetches and saves tokens, and the next login reuses them', async t => {
	muteConsole(t);
	const credentialsFile = path.join(createTemporaryDirectory(t), 'credentials');
	const server = await startServer(t, {
		'/auth/token': () => ({json: {access_token: 'access', refresh_token: 'refresh'}}), // eslint-disable-line camelcase
	});

	const first = createClient({prefixUrl: server.prefixUrl, credentialsFile});
	await first.login(false);
	const second = createClient({prefixUrl: server.prefixUrl, credentialsFile});
	await second.login(false);

	assert.deepEqual(server.paths(), ['/auth/token']);
	assert.ok(first.clientId);
	assert.equal(first.accessToken, 'access');
	assert.deepEqual(readState(second), readState(first));
});

test('saved credentials are encrypted and can be reloaded', async t => {
	const {error} = muteConsole(t);
	const credentialsFile = await saveCredentials(t);

	const any = createOfflineClient({credentialsFile});
	await any._loadCredentials();

	assert.deepEqual(readState(any), SAVED);
	assert.equal(error.mock.callCount(), 0);
	const contents = fs.readFileSync(credentialsFile, 'utf8');
	for (const secret of [...Object.values(SAVED), PASSWORD]) {
		assert.ok(!contents.includes(secret));
	}
});

test('a wrong password loads nothing', async t => {
	const {error} = muteConsole(t);
	const credentialsFile = await saveCredentials(t);

	const any = createOfflineClient({credentialsFile, password: 'wrong'});
	await any._loadCredentials();

	assert.deepEqual(readState(any), EMPTY);
	assert.equal(error.mock.callCount(), 1);
});

test('a missing file loads nothing', async t => {
	const {error} = muteConsole(t);
	const any = createOfflineClient({credentialsFile: path.join(createTemporaryDirectory(t), 'missing')});

	await any._loadCredentials();

	assert.deepEqual(readState(any), EMPTY);
	assert.equal(error.mock.callCount(), 0);
});

test('truncated and corrupt files load nothing', async t => {
	const {error} = muteConsole(t);
	const credentialsFile = await saveCredentials(t);
	const contents = fs.readFileSync(credentialsFile, 'utf8');
	const {iv, cipher} = JSON.parse(contents);

	const cases = {
		'empty file': '',
		'truncated JSON': contents.slice(0, contents.length / 2),
		'not JSON': 'not json',
		'null JSON': 'null',
		'missing cipher': JSON.stringify({iv}),
		'missing iv': JSON.stringify({cipher}),
		'truncated iv': JSON.stringify({iv: iv.slice(0, 8), cipher}),
		'truncated cipher': JSON.stringify({iv, cipher: cipher.slice(0, -2)}),
	};

	for (const [name, corrupted] of Object.entries(cases)) {
		fs.writeFileSync(credentialsFile, corrupted);
		error.mock.resetCalls();
		const any = createOfflineClient({credentialsFile});

		await any._loadCredentials(); // eslint-disable-line no-await-in-loop

		assert.deepEqual(readState(any), EMPTY, name);
		assert.equal(error.mock.callCount(), 1, name);
	}
});

test('property: credentials survive an encrypt and decrypt round trip', () => {
	const any = createOfflineClient();
	// Every code point, including lone surrogates
	const password = fc.string({unit: fc.nat(0x10_FF_FF).map(codePoint => String.fromCodePoint(codePoint))});

	fc.assert(
		fc.property(fc.jsonValue(), password, (credentials, secret) => {
			const decrypted = any._decryptCredentials(any._encryptCredentials(credentials, secret), secret);
			// Compare with what JSON itself preserves, as it turns -0 into 0
			assert.deepEqual(decrypted, JSON.parse(JSON.stringify(credentials)));
		}),
		{numRuns: NUM_RUNS},
	);
});

test('property: _loadCredentials never rejects, whatever the file contains', async t => {
	muteConsole(t);
	const credentialsFile = path.join(createTemporaryDirectory(t), 'credentials');
	const any = createOfflineClient({credentialsFile});

	const hex = fc.uint8Array({maxLength: 64}).map(bytes => Buffer.from(bytes).toString('hex'));
	const contents = fc.oneof(
		{weight: 3, arbitrary: fc.uint8Array({maxLength: 512})},
		// Bytes that get past JSON.parse, to reach the decryption code
		{weight: 1, arbitrary: fc.json().map(json => Buffer.from(json))},
		{weight: 1, arbitrary: fc.record({iv: hex, cipher: hex}).map(object => Buffer.from(JSON.stringify(object)))},
		// Correctly encrypted, but not necessarily an object
		{weight: 1, arbitrary: fc.jsonValue().map(value => Buffer.from(any._encryptCredentials(value, PASSWORD)))},
	);

	await fc.assert(
		fc.asyncProperty(contents, async bytes => {
			fs.writeFileSync(credentialsFile, bytes);
			await any._loadCredentials();
		}),
		{numRuns: NUM_RUNS},
	);
});
