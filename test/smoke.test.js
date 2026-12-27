const assert = require('assert/strict');
const {Buffer} = require('buffer');
const {test} = require('node:test');
const AnyList = require('../lib');

// These tests run offline. `credentialsFile` must always be passed explicitly,
// because the default is the real `~/.anylist_credentials`.
const createClient = () => {
	const any = new AnyList({
		email: 'test@example.com',
		password: 'hunter2',
		credentialsFile: null,
	});

	const requests = [];
	any.client.post = async (url, {body}) => {
		requests.push({url, payload: readOperations(body)});
	};

	any.authClient.post = () => {
		throw new Error('Tests must not make authentication requests');
	};

	// Without these, the factory functions fetch the account's data first.
	any.recipeDataId = 'recipe-data-id';
	any.calendarId = 'calendar-id';

	return {any, requests};
};

// Extract the raw bytes of the only field ("operations") in a multipart form.
const readOperations = form => {
	const body = form.getBuffer();
	const headerEnd = body.indexOf('\r\n\r\n');
	const footerStart = body.lastIndexOf(`\r\n--${form.getBoundary()}--`);

	assert.match(body.subarray(0, headerEnd).toString(), /name="operations"/);
	assert.ok(footerStart > headerEnd);

	return Buffer.from(body.subarray(headerEnd + 4, footerStart));
};

const decodeOnlyOperation = (List, request) => {
	const {operations} = List.decode(request.payload);
	assert.equal(operations.length, 1);
	return operations[0];
};

test('constructs a client with empty state', () => {
	const any = new AnyList({email: 'test@example.com', password: 'hunter2', credentialsFile: null});

	assert.equal(any.email, 'test@example.com');
	assert.equal(any.credentialsFile, null);
	assert.deepEqual(any.lists, []);
	assert.deepEqual(any.recipes, []);
	assert.equal(typeof any.protobuf.PBUserDataResponse.decode, 'function');
});

test('saves a recipe', async () => {
	const {any, requests} = createClient();
	const recipe = await any.createRecipe({
		name: 'Congee',
		note: 'Stir often',
		preparationSteps: ['Rinse rice', 'Simmer'],
		ingredients: [{
			rawIngredient: '1 garlic, chopped',
			name: 'garlic',
			quantity: '1',
			note: 'chopped',
		}],
		rating: 5,
		scaleFactor: 1.5,
		cookTime: 300,
	});

	await recipe.save();

	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, 'data/user-recipe-data/update');

	const operation = decodeOnlyOperation(any.protobuf.PBRecipeOperationList, requests[0]);
	assert.equal(operation.metadata.handlerId, 'save-recipe');
	assert.equal(operation.recipeDataId, 'recipe-data-id');
	assert.equal(operation.recipe.identifier, recipe.identifier);
	assert.equal(operation.recipe.name, 'Congee');
	assert.equal(operation.recipe.note, 'Stir often');
	assert.deepEqual(operation.recipe.preparationSteps, ['Rinse rice', 'Simmer']);
	assert.equal(operation.recipe.rating, 5);
	assert.equal(operation.recipe.scaleFactor, 1.5);
	assert.equal(operation.recipe.cookTime, 300);

	assert.equal(operation.recipe.ingredients.length, 1);
	const [ingredient] = operation.recipe.ingredients;
	assert.equal(ingredient.rawIngredient, '1 garlic, chopped');
	assert.equal(ingredient.name, 'garlic');
	assert.equal(ingredient.quantity, '1');
	assert.equal(ingredient.note, 'chopped');
});

test('saves a recipe collection', async () => {
	const {any, requests} = createClient();
	const collection = any.createRecipeCollection({name: 'Breakfast', recipeIds: ['recipe-1', 'recipe-2']});

	await collection.save();

	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, 'data/user-recipe-data/update');

	const operation = decodeOnlyOperation(any.protobuf.PBRecipeOperationList, requests[0]);
	assert.equal(operation.metadata.handlerId, 'new-recipe-collection');
	assert.equal(operation.recipeDataId, 'recipe-data-id');
	assert.equal(operation.recipeCollection.identifier, collection.identifier);
	assert.equal(operation.recipeCollection.name, 'Breakfast');
	assert.deepEqual(operation.recipeCollection.recipeIds, ['recipe-1', 'recipe-2']);
});

test('saves a new meal planning calendar event', async () => {
	const {any, requests} = createClient();
	const event = await any.createEvent({
		title: 'Laundry',
		details: 'Whites only',
		date: new Date('2024-02-29T12:00:00Z'),
	});

	await event.save();

	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, 'data/meal-planning-calendar/update');

	const operation = decodeOnlyOperation(any.protobuf.PBCalendarOperationList, requests[0]);
	assert.equal(operation.metadata.handlerId, 'new-event');
	assert.equal(operation.calendarId, 'calendar-id');
	assert.equal(operation.updatedEvent.identifier, event.identifier);
	assert.equal(operation.updatedEvent.calendarId, 'calendar-id');
	assert.equal(operation.updatedEvent.title, 'Laundry');
	assert.equal(operation.updatedEvent.details, 'Whites only');
	assert.equal(operation.updatedEvent.date, '2024-02-29');
});
