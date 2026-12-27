const express = require('express');
const swaggerUi = require('swagger-ui-express');
const router = express.Router();

const obj = (properties, required = []) => ({
  type: 'object', properties, required
});
const str = { type: 'string' };
const uuid = { type: 'string', format: 'uuid' };
const num = { type: 'number' };
const int = { type: 'integer' };
const lat = { type: 'number', minimum: -90, maximum: 90 };
const lng = { type: 'number', minimum: -180, maximum: 180 };
const body = schema => ({
  required: true,
  content: { 'application/json': { schema } }
});
const param = (name, where, schema = str) => ({
  name, in: where, required: true, schema
});
const errors = {
  400: { description: 'Invalid request' },
  401: { description: 'Authentication or signature failed' },
  403: { description: 'Forbidden' },
  404: { description: 'Not found' },
  409: { description: 'Conflict or invalid state transition' }
};
const operation = (summary, tag, options = {}) => ({
  summary, tags: [tag],
  responses: { 200: { description: 'Successful response' },
    201: { description: 'Resource created' }, ...errors },
  ...options
});
const spec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Live API',
    version: '1.0.0',
    description: 'Food delivery orders, payment, dispatch, live tracking and AI support.'
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
    }
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: operation('Health check', 'System', { security: [] })
    },
    '/api/auth/register': {
      post: operation('Register a customer', 'Auth', {
        security: [],
        requestBody: body(obj({ name: str, email: str, password: str },
          ['name', 'email', 'password']))
      })
    },
    '/api/auth/login': {
      post: operation('Log in and obtain JWT', 'Auth', {
        security: [],
        requestBody: body(obj({ email: str, password: str }, ['email', 'password']))
      })
    },
    '/api/auth/me': {
      get: operation('Current authenticated user', 'Auth')
    },
    '/api/eval/actors': {
      post: operation('Create synthetic evaluation actors when enabled', 'Evaluation', {
        security: [],
        requestBody: body(obj({
          riders: int, restaurants: int, customers: int,
          near: obj({ lat, lng }, ['lat', 'lng']),
          rider_capacity: int
        }))
      })
    },
    '/api/orders': {
      post: operation('Create order (customer; idempotent)', 'Orders', {
        parameters: [param('Idempotency-Key', 'header')],
        requestBody: body(obj({
          restaurant_id: uuid, total: num,
          pickup_lat: lat, pickup_lng: lng,
          dropoff_lat: lat, dropoff_lng: lng
        }, ['restaurant_id', 'total', 'dropoff_lat', 'dropoff_lng']))
      })
    },
    '/api/orders/{id}': {
      get: operation('Read authorized order', 'Orders', {
        parameters: [param('id', 'path', uuid)]
      })
    },
    '/api/orders/{id}/status': {
      post: operation('Apply legal order status transition', 'Orders', {
        parameters: [param('id', 'path', uuid)],
        requestBody: body(obj({
          status: { type: 'string', enum: [
            'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'
          ] }
        }, ['status']))
      })
    },
    '/api/riders/{id}/location': {
      post: operation('Update own rider location and heartbeat', 'Riders', {
        parameters: [param('id', 'path', uuid)],
        requestBody: body(obj({ lat, lng }, ['lat', 'lng']))
      })
    },
    '/api/riders/{id}/offers': {
      get: operation('List own unexpired offers', 'Riders', {
        parameters: [param('id', 'path', uuid)]
      })
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: operation('Accept offer atomically before expiry', 'Riders', {
        parameters: [param('id', 'path', uuid), param('offerId', 'path', uuid)]
      })
    },
    '/api/orders/{id}/track': {
      get: operation('Stream authorized order updates and ETA (SSE)', 'Tracking', {
        parameters: [param('id', 'path', uuid)],
        responses: {
          200: { description: 'Live event stream',
            content: { 'text/event-stream': { schema: str } } },
          ...errors
        }
      })
    },
    '/api/payments/webhook': {
      post: operation('Verify signed mock payment event', 'Payments', {
        security: [],
        parameters: [param('X-Signature', 'header', {
          type: 'string', description: 't=<Unix seconds>,v1=<HMAC SHA-256 hex>'
        })],
        requestBody: body(obj({
          id: str, type: { type: 'string', enum: ['payment.succeeded'] },
          data: obj({ order_id: uuid, amount: num }, ['order_id', 'amount'])
        }, ['id', 'type', 'data']))
      })
    },
    '/api/support/ask': {
      post: operation('Ask about an authorized order using database-backed AI support', 'Support', {
        requestBody: body(obj({ order_id: uuid, question: str },
          ['order_id', 'question']))
      })
    }
  }
};

router.get('/openapi.json', (req, res) => res.json(spec));
router.use('/', swaggerUi.serve, swaggerUi.setup(spec));
module.exports = router;