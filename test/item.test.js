const assert = require('node:assert/strict');
const {test} = require('node:test');
const {LIST_ID, USER_ID, setup, summarize} = require('./list-helpers');

test('README flow: add, edit, save and remove an item', async () => {
	const {any, list, requests} = setup();

	const chips = await list.addItem(any.createItem({name: 'Chips'}));
	chips.checked = true;
	chips.quantity = '2';
	await chips.save();

	assert.equal(requests.length, 2);
	assert.equal(requests[1].path, 'data/shopping-lists/update');
	assert.deepEqual(summarize(requests[1]), [
		['set-list-item-checked', 'y'],
		['set-list-item-quantity', '2'],
	]);

	await chips.save();
	assert.equal(requests.length, 2);

	await list.removeItem(chips);
	assert.equal(requests.length, 3);
	assert.deepEqual(summarize(requests[2]), [['remove-shopping-list-item', null]]);
	assert.deepEqual(list.items, []);
});

test('save() makes no request for an item without edits', async () => {
	const {any, list, requests} = setup();
	const item = any.createItem({name: 'Chips'});

	await item.save();
	assert.equal(requests.length, 0);

	await list.addItem(item);
	await item.save();
	assert.equal(requests.length, 1);
});

test('save() sends every editable field with its handler and IDs', async () => {
	const {any, requests} = setup();
	const item = any.createItem({listId: LIST_ID, identifier: 'I1', name: 'Chips', checked: true});

	item.name = 'Crisps';
	item.quantity = 3;
	item.details = 'Salted';
	item.checked = false;
	item.categoryMatchId = 'snacks';
	item.manualSortIndex = 7;
	await item.save();

	assert.deepEqual(summarize(requests[0]), [
		['set-list-item-name', 'Crisps'],
		['set-list-item-quantity', '3'],
		['set-list-item-details', 'Salted'],
		['set-list-item-checked', 'n'],
		['set-list-item-category-match-id', 'snacks'],
		['set-list-item-sort-order', '7'],
	]);

	const {operations} = requests[0];
	for (const op of operations) {
		assert.equal(op.listId, LIST_ID);
		assert.equal(op.listItemId, 'I1');
		assert.equal(op.userId, USER_ID);
	}

	assert.equal(new Set(operations.map(op => op.operationId)).size, operations.length);
});

test('save() sends a field edited several times once, with its latest value', async () => {
	const {any, requests} = setup();
	const item = any.createItem({listId: LIST_ID, name: 'Chips'});

	item.quantity = '1';
	item.quantity = '2';
	item.quantity = '3';
	await item.save();

	assert.deepEqual(summarize(requests[0]), [['set-list-item-quantity', '3']]);
});

test('save(true) uses the favorites endpoint', async () => {
	const {any, requests} = setup();
	const item = any.createItem({listId: LIST_ID, name: 'Chips'});

	item.name = 'Crisps';
	await item.save(true);

	assert.equal(requests[0].path, 'data/starter-lists/update');
	assert.deepEqual(summarize(requests[0]), [['set-list-item-name', 'Crisps']]);
});

test('a rejected save() keeps its edits for the next one', async () => {
	const {any, requests} = setup();
	const item = any.createItem({listId: LIST_ID, name: 'Chips'});

	item.checked = true;
	item.quantity = '2';

	any.client.respond = async () => {
		throw new Error('offline');
	};

	await assert.rejects(item.save(), /offline/);

	any.client.respond = async () => {};
	await item.save();
	assert.deepEqual(summarize(requests[1]), [
		['set-list-item-checked', 'y'],
		['set-list-item-quantity', '2'],
	]);

	await item.save();
	assert.equal(requests.length, 2);
});

test('edits made during an in-flight save() are sent by the next one', async () => {
	const {any, requests} = setup();
	const item = any.createItem({listId: LIST_ID, name: 'Chips'});
	let finishRequest;

	any.client.respond = () => new Promise(resolve => {
		finishRequest = resolve;
	});

	item.checked = true;
	item.quantity = '1';
	const saving = item.save();

	// One field that is part of the request, and one that is not
	item.quantity = '2';
	item.details = 'Salted';
	finishRequest();
	await saving;

	assert.deepEqual(summarize(requests[0]), [
		['set-list-item-checked', 'y'],
		['set-list-item-quantity', '1'],
	]);

	any.client.respond = async () => {};
	await item.save();
	assert.deepEqual(summarize(requests[1]), [
		['set-list-item-quantity', '2'],
		['set-list-item-details', 'Salted'],
	]);

	await item.save();
	assert.equal(requests.length, 2);
});

test('setters reject invalid edits without queuing them', async () => {
	const {any, requests} = setup();
	const item = any.createItem({listId: LIST_ID, name: 'Chips', userId: USER_ID});

	assert.throws(() => {
		item.identifier = 'I2';
	}, /cannot update an item ID/);
	assert.throws(() => {
		item.listId = 'L2';
	}, /cannot move items between lists/);
	assert.throws(() => {
		item.userId = 'U2';
	}, /Cannot set user ID/);
	assert.throws(() => {
		item.checked = 'yes';
	}, TypeError);
	assert.throws(() => {
		item.manualSortIndex = '1';
	}, TypeError);

	await item.save();
	assert.equal(requests.length, 0);
});

test('getters and toJSON() reflect local edits', () => {
	const {any} = setup();
	const item = any.createItem({
		listId: LIST_ID, identifier: 'I1', name: 'Chips', userId: USER_ID,
	});

	item.quantity = 2;
	item.details = 'Salted';
	item.checked = true;
	item.manualSortIndex = 1;

	const expected = {
		listId: LIST_ID,
		identifier: 'I1',
		name: 'Chips',
		details: 'Salted',
		quantity: '2',
		checked: true,
		manualSortIndex: 1,
		userId: USER_ID,
		categoryMatchId: 'other',
	};

	assert.deepEqual(item.toJSON(), expected);
	for (const [field, value] of Object.entries(expected)) {
		assert.equal(item[field], value);
	}
});
