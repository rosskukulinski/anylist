const assert = require('node:assert/strict');
const {test} = require('node:test');
const {LIST_ID, USER_ID, setup} = require('./list-helpers');

const VARIANTS = [
	{
		isFavorite: false,
		path: 'data/shopping-lists/update',
		addHandler: 'add-shopping-list-item',
		removeHandler: 'remove-shopping-list-item',
	},
	{
		isFavorite: true,
		path: 'data/starter-lists/update',
		addHandler: 'add-item',
		removeHandler: 'remove-item',
	},
];

for (const {isFavorite, path, addHandler, removeHandler} of VARIANTS) {
	test(`addItem() sends the whole item (isFavorite=${isFavorite})`, async () => {
		const {any, list, requests} = setup();
		const item = any.createItem({name: 'Chips', details: 'Salted'});

		assert.equal(await list.addItem(item, isFavorite), item);

		assert.equal(requests.length, 1);
		assert.equal(requests[0].path, path);
		assert.equal(requests[0].operations.length, 1);

		const [op] = requests[0].operations;
		assert.equal(op.handlerId, addHandler);
		assert.ok(op.operationId);
		assert.equal(op.userId, USER_ID);
		assert.equal(op.listId, LIST_ID);
		assert.equal(op.listItemId, item.identifier);
		assert.equal(op.listItem.identifier, item.identifier);
		assert.equal(op.listItem.listId, LIST_ID);
		assert.equal(op.listItem.name, 'Chips');
		assert.equal(op.listItem.details, 'Salted');

		assert.equal(item.listId, LIST_ID);
		assert.deepEqual(list.items, [item]);
	});

	test(`removeItem() removes only the given item (isFavorite=${isFavorite})`, async () => {
		const {any, list, requests} = setup();
		const chips = await list.addItem(any.createItem({name: 'Chips'}), isFavorite);
		const salsa = await list.addItem(any.createItem({name: 'Salsa'}), isFavorite);

		await list.removeItem(chips, isFavorite);

		assert.equal(requests.length, 3);
		assert.equal(requests[2].path, path);
		assert.equal(requests[2].operations.length, 1);

		const [op] = requests[2].operations;
		assert.equal(op.handlerId, removeHandler);
		assert.ok(op.operationId);
		assert.equal(op.userId, USER_ID);
		assert.equal(op.listId, LIST_ID);
		assert.equal(op.listItemId, chips.identifier);

		assert.deepEqual(list.items, [salsa]);
	});

	test(`addItem() and removeItem() send the quantity (isFavorite=${isFavorite})`, async () => {
		const {any, list, requests} = setup();
		const chips = await list.addItem(any.createItem({name: 'Chips', quantity: '2 bags'}), isFavorite);

		await list.removeItem(chips, isFavorite);

		assert.deepEqual(requests.map(request => request.operations[0].handlerId), [addHandler, removeHandler]);
		for (const {operations: [{listItem}]} of requests) {
			assert.equal(listItem.quantityPb.amount, '2 bags');
		}

		assert.deepEqual(list.items, []);
	});
}

test('addItem() sends numeric quantities as strings, and leaves out empty ones', async () => {
	const {any, list, requests} = setup();

	for (const quantity of [2, 0, undefined, null, '']) {
		await list.addItem(any.createItem({name: 'Chips', quantity})); // eslint-disable-line no-await-in-loop
	}

	assert.deepEqual(
		requests.map(({operations: [{listItem}]}) => listItem.quantityPb && listItem.quantityPb.amount),
		['2', '0', null, null, null],
	);
});

test('uncheckAll() sends a single list-level operation', async () => {
	const {list, requests} = setup();

	await list.uncheckAll();

	assert.equal(requests.length, 1);
	assert.equal(requests[0].path, 'data/shopping-lists/update');
	assert.equal(requests[0].operations.length, 1);

	const [op] = requests[0].operations;
	assert.equal(op.handlerId, 'uncheck-all');
	assert.ok(op.operationId);
	assert.equal(op.userId, USER_ID);
	assert.equal(op.listId, LIST_ID);
	assert.equal(op.listItemId, null);
});

test('a rejected request leaves the local items unchanged', async () => {
	const {any, list} = setup();
	const chips = await list.addItem(any.createItem({name: 'Chips'}));

	any.client.respond = async () => {
		throw new Error('offline');
	};

	await assert.rejects(list.addItem(any.createItem({name: 'Salsa'})), /offline/);
	await assert.rejects(list.removeItem(chips), /offline/);
	assert.deepEqual(list.items, [chips]);
});

test('addItem() rejects anything that is not an Item', async () => {
	const {list, requests} = setup();

	await assert.rejects(list.addItem({name: 'Chips'}), TypeError);
	assert.equal(requests.length, 0);
});

test('items can be looked up by ID and by name', async () => {
	const {any, list} = setup();
	const chips = await list.addItem(any.createItem({name: 'Chips'}));

	assert.equal(list.getItemById(chips.identifier), chips);
	assert.equal(list.getItemByName('Chips'), chips);
	assert.equal(list.getItemByName('Salsa'), undefined);
});
