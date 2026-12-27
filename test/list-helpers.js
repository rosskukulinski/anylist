const assert = require('node:assert/strict');
const AnyList = require('../lib');
const List = require('../lib/list');
const {EMAIL, PASSWORD} = require('./helpers');

const LIST_ID = 'L1';
const USER_ID = 'U1';

/**
 * Build an offline AnyList client. `requests` collects every
 * `client.post` call with its operations decoded from the wire format.
 * Replace `any.client.respond` to delay or reject responses.
 */
function setup() {
	const any = new AnyList({email: EMAIL, password: PASSWORD, credentialsFile: null});
	const requests = [];

	any.uid = USER_ID;
	any.client = {
		async respond() {},
		async post(path, {body}) {
			const operations = decodeOperations(any.protobuf, body);
			for (const op of operations) {
				assert.ok(op.handlerId, 'Every operation needs a handlerId');
			}

			requests.push({path, operations});
			await this.respond();
		},
	};

	const list = new List({identifier: LIST_ID, name: 'Walmart', items: []}, any);

	return {any, list, requests};
}

function decodeOperations(protobuf, form) {
	const body = form.getBuffer();
	const start = body.indexOf('\r\n\r\n') + 4;
	const end = body.lastIndexOf(`\r\n--${form.getBoundary()}--`);

	return protobuf.PBListOperationList.decode(body.subarray(start, end)).operations.map(op => ({
		operationId: op.metadata.operationId,
		handlerId: op.metadata.handlerId,
		userId: op.metadata.userId,
		listId: op.listId,
		listItemId: op.listItemId,
		updatedValue: op.updatedValue,
		listItem: op.listItem,
	}));
}

/** Reduce operations to `[handlerId, updatedValue]` pairs. */
function summarize(request) {
	return request.operations.map(op => [op.handlerId, op.updatedValue]);
}

module.exports = {
	LIST_ID,
	USER_ID,
	setup,
	summarize,
};
