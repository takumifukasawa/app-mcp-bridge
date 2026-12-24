/**
 * An excerpt of a real app's catalogue, with the hashes that app listed before this package existed:
 * a client compares them, so they must not change.
 */
import type { TwoWindowMethodSpec } from './two-window-app.js';

export const TWO_WINDOW_METHODS: readonly TwoWindowMethodSpec[] = [
  {
    name: 'rr.hello',
    target: 'main',
    traits: { access: 'read' },
    summary: 'Authenticate with the token of the discovery file; lists the methods.',
    params: {
      type: 'object',
      required: ['token'],
      properties: { token: { type: 'string' } },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['app', 'apiVersion', 'methods'],
      properties: {
        app: {
          type: 'object',
          properties: {
            name: { const: 'render-riff' },
            version: { type: 'string' },
            mode: { enum: ['dev', 'packaged'] },
          },
        },
        apiVersion: { type: 'integer' },
        methods: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'hash'],
            properties: { name: { type: 'string' }, hash: { type: 'string' } },
          },
        },
      },
    },
  },
  {
    name: 'rr.status',
    target: 'main',
    traits: { access: 'read' },
    summary: 'The state of the app and its windows.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: {
      type: 'object',
      required: ['app', 'project', 'scene', 'engine', 'playing', 'errors', 'panic', 'windows'],
      properties: {
        app: {
          type: 'object',
          properties: { version: { type: 'string' }, mode: { enum: ['dev', 'packaged'] } },
        },
        project: {
          type: 'object',
          properties: { root: { type: 'string' }, name: { type: 'string' } },
        },
        scene: { type: ['object', 'null'], properties: { name: { type: 'string' } } },
        engine: {
          type: ['object', 'null'],
          properties: { state: { type: 'string' }, message: { type: 'string' } },
        },
        playing: { type: ['boolean', 'null'] },
        errors: { type: ['integer', 'null'] },
        panic: { type: ['string', 'null'], enum: ['off', 'bypass', 'blackout', null] },
        windows: {
          type: 'object',
          properties: { editor: { enum: ['up', 'down'] }, output: { enum: ['up', 'down'] } },
        },
      },
    },
  },
  {
    name: 'commands.run',
    target: 'main',
    traits: { access: 'write', undo: 'none', effects: ['live', 'file'], dynamic: true },
    summary: 'Run a command by id with args; returns its result.',
    params: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', minLength: 1 },
        args: {},
        allowRelaunch: { type: 'boolean' },
        window: { enum: ['editor', 'output'] },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['id', 'window'],
      properties: {
        id: { type: 'string' },
        window: { enum: ['editor', 'output'] },
        result: {},
        relaunch: { const: true },
      },
    },
    timeoutMs: 30000,
  },
  {
    name: 'scene.get',
    target: 'main',
    traits: { access: 'read' },
    summary: 'The scene, as edited or as shown.',
    params: {
      type: 'object',
      required: ['layer'],
      properties: {
        layer: { enum: ['authored', 'runtime', 'live'] },
        afterSeq: { type: 'integer', minimum: 0, description: 'runtime and live only.' },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['layer', 'seq', 'name', 'scene', 'playing'],
      properties: {
        layer: { enum: ['authored', 'runtime', 'live'] },
        seq: { type: ['integer', 'null'] },
        name: { type: ['string', 'null'] },
        scene: {
          type: 'object',
          description:
            'A scene document (packages/scene: version + entities). Entity components are a list [{id, type, data}] (ids unique within the entity). Scene version 8: an entity has no actor (since 6); its role (Mesh, Light, Camera, ...) is its primary component (the first of a primary type; at most one), its kind is data.kind, and any component may carry data.enabled (absent = on). A particles component runs one VFX lane per entity: data.lane names the effect file vfx/<lane>.vfx.json (or free-particles = effect freeParticles); its live params are vfx.<entity id>.throttle and vfx.<entity id>.<module id>.<param> (since 8). Saved values of one entity (e.g. its colour) over the effect file: data.params {"<module id>": {"<param>": value}} and data.throttle (0..1), the defaults of those live params; a set creates no parent object, so set the first missing one (components.<id>.data.params as a whole when it is absent).',
          required: ['version', 'entities'],
          properties: { version: { type: 'integer' }, entities: { type: 'array' } },
        },
        playing: { type: 'boolean' },
      },
    },
  },
  {
    name: 'scene.apply',
    target: 'editor',
    traits: { access: 'write', undo: 'app', effects: ['live'] },
    summary: 'Apply scene ops as one undo step.',
    params: {
      type: 'object',
      required: ['ops'],
      properties: {
        ops: {
          type: 'array',
          minItems: 1,
          items: {
            oneOf: [
              {
                type: 'object',
                required: ['op', 'id', 'path'],
                properties: {
                  op: { const: 'set' },
                  id: { type: 'string' },
                  path: {
                    type: 'array',
                    minItems: 1,
                    items: { type: ['string', 'integer'] },
                    description:
                      'Keys from the entity root. A string key into an array picks the item whose id is that string (components: ["components", "<component id from scene.get>", "data", "<field>"]; the role\'s data too, e.g. a light\'s intensity); an integer is an index. A path starting "actor" is refused (scene version 6: use components.<id>.data...; the role is the primary component). data.kind cannot be set alone: set the whole data to switch the kind. ["transform","r"] is the rotation in Euler degrees [x, y, z], order YXZ (roll around Z, then pitch around X, then yaw around Y; +x looks up, +y turns left, +z rolls counter-clockwise seen from behind; scene version 7), kept as given (720 stays 720), each |v| <= 1e6; a quaternion (4 numbers) is refused.',
                  },
                  value: {
                    description:
                      'JSON; absent deletes the key. ["components", "<new id>"] + {id, type, data} adds a component; absent removes it.',
                  },
                },
              },
              {
                type: 'object',
                required: ['op', 'entities'],
                properties: {
                  op: { const: 'add' },
                  entities: { type: 'array', minItems: 1, items: { type: 'object' } },
                  at: { type: 'array', items: { type: 'integer' } },
                },
              },
              {
                type: 'object',
                required: ['op', 'id'],
                properties: { op: { const: 'remove' }, id: { type: 'string' } },
              },
              {
                type: 'object',
                required: ['op', 'id', 'parent'],
                properties: {
                  op: { const: 'reparent' },
                  id: { type: 'string' },
                  parent: { type: ['string', 'null'] },
                  index: { type: 'integer' },
                },
              },
            ],
          },
        },
        label: { type: 'string', description: 'The undo step name.' },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['seq', 'discardedOnStop'],
      properties: { seq: { type: 'integer' }, discardedOnStop: { type: 'boolean' } },
    },
  },
  {
    name: 'console.read',
    target: 'editor',
    traits: { access: 'read' },
    summary: 'The lines of the console.',
    params: {
      type: 'object',
      properties: {
        after: { type: 'integer', minimum: 0 },
        level: { enum: ['info', 'warn', 'error'] },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['lines', 'next', 'dropped'],
      properties: {
        lines: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'time', 'level', 'source', 'message'],
            properties: {
              id: { type: 'integer' },
              time: { type: 'number' },
              level: { enum: ['info', 'warn', 'error'] },
              source: { type: 'string' },
              message: { type: 'string' },
            },
          },
        },
        next: { type: 'integer' },
        dropped: { type: 'integer' },
      },
    },
  },
  {
    name: 'capture',
    target: 'main',
    traits: { access: 'read' },
    summary: 'A picture of a view.',
    params: {
      type: 'object',
      required: ['target'],
      properties: {
        target: { enum: ['game', 'scene', 'editorWindow'] },
        width: { type: 'integer', minimum: 1, maximum: 8192 },
        height: { type: 'integer', minimum: 1, maximum: 8192 },
        afterSeq: { type: 'integer', minimum: 0 },
        inline: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['path', 'width', 'height', 'seq'],
      properties: {
        path: { type: 'string' },
        width: { type: 'integer' },
        height: { type: 'integer' },
        seq: { type: ['integer', 'null'] },
        png: { type: 'string', contentEncoding: 'base64' },
      },
    },
    resultKind: 'image',
    timeoutMs: 20000,
  },
  {
    name: 'vfx.apply',
    target: 'output',
    traits: { access: 'write', undo: 'own', effects: ['live', 'file'] },
    summary: 'Edit an effect; it has an undo of its own.',
    params: {
      type: 'object',
      required: ['name', 'ops'],
      properties: {
        name: {
          type: 'string',
          minLength: 1,
          description: 'Effect name = file vfx/<name>.vfx.json.',
        },
        ops: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'object',
            required: ['op', 'path'],
            properties: {
              op: { enum: ['set', 'insert', 'remove', 'test'] },
              path: { type: 'array', minItems: 1, items: { type: ['string', 'integer'] } },
              index: { type: 'integer', minimum: 0, description: 'insert only (default: append).' },
              value: {
                description:
                  'set / insert; test: the value the path must hold (absent: the path must not exist).',
              },
            },
            additionalProperties: false,
          },
        },
        label: { type: 'string', minLength: 1, maxLength: 200, description: 'The undo step name.' },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['status', 'revision', 'lanes', 'errors', 'warnings', 'opCount'],
      properties: {
        status: { enum: ['applied', 'staged', 'stored', 'failed'] },
        stage: { enum: ['validate', 'build'] },
        revision: { type: ['integer', 'null'] },
        lanes: {
          type: 'array',
          items: {
            type: 'object',
            required: ['lane', 'revision', 'status'],
            properties: {
              lane: { type: 'string' },
              revision: { type: 'integer' },
              status: { enum: ['applied', 'staged', 'stale', 'failed'] },
              errors: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        errors: { type: 'array', items: { type: 'string' } },
        warnings: { type: 'array', items: { type: 'string' } },
        opCount: { type: 'integer' },
      },
    },
    timeoutMs: 20000,
  },
  {
    name: 'modules.list',
    target: 'main',
    traits: { access: 'read' },
    summary: 'The modules of the app.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: {
      type: 'object',
      required: ['modules'],
      properties: {
        modules: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'kind', 'alwaysOn', 'state', 'reason', 'dependencies', 'components'],
            properties: {
              name: { type: 'string' },
              kind: { enum: ['built-in', 'plugin', 'project'] },
              alwaysOn: { type: 'boolean' },
              state: { enum: ['enabled', 'disabled', 'dependency-disabled'] },
              reason: { type: ['string', 'null'] },
              dependencies: { type: 'array', items: { type: 'string' } },
              components: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    },
  },
  {
    name: 'modules.set',
    target: 'main',
    traits: { access: 'write', undo: 'none', effects: ['writesProject', 'live'] },
    summary: 'Switch a module on or off for the open project.',
    params: {
      type: 'object',
      required: ['name', 'enabled'],
      properties: { name: { type: 'string' }, enabled: { type: 'boolean' } },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['modules', 'changed'],
      properties: {
        modules: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'kind', 'alwaysOn', 'state', 'reason', 'dependencies', 'components'],
            properties: {
              name: { type: 'string' },
              kind: { enum: ['built-in', 'plugin', 'project'] },
              alwaysOn: { type: 'boolean' },
              state: { enum: ['enabled', 'disabled', 'dependency-disabled'] },
              reason: { type: ['string', 'null'] },
              dependencies: { type: 'array', items: { type: 'string' } },
              components: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        changed: { type: 'boolean' },
      },
    },
  },
  {
    name: 'params.set',
    target: 'output',
    traits: { access: 'write', undo: 'none', effects: ['live'], dynamic: true },
    summary: 'Set one live param.',
    params: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        value: {
          oneOf: [
            { type: 'number' },
            { type: 'boolean' },
            { type: 'string' },
            { type: 'array', items: { type: 'number' } },
          ],
        },
        normalized: { type: 'number', minimum: 0, maximum: 1 },
      },
      additionalProperties: false,
    },
    result: {
      type: 'object',
      required: ['id', 'value', 'base', 'held'],
      properties: {
        id: { type: 'string' },
        value: {
          oneOf: [
            { type: 'number' },
            { type: 'boolean' },
            { type: 'string' },
            { type: 'array', items: { type: 'number' } },
          ],
        },
        base: {
          oneOf: [
            { type: 'number' },
            { type: 'boolean' },
            { type: 'string' },
            { type: 'array', items: { type: 'number' } },
          ],
        },
        held: { type: 'boolean' },
      },
    },
  },
];

export const TWO_WINDOW_HASHES: Readonly<Record<string, string>> = {
  'rr.hello': 'de6896d81cdfacbf',
  'rr.status': '2fdd7905beb05651',
  'commands.run': 'dd779a116e9d46e9',
  'scene.get': '98ab2145cb1e3497',
  'scene.apply': '43b420febc119ce9',
  'console.read': '6cb715e1cf377bd3',
  capture: 'a27d3a53592096e2',
  'vfx.apply': '51a4f88a3313ed27',
  'modules.list': '83a04cc6a6aede1c',
  'modules.set': 'c74df741d1fce6c4',
  'params.set': '07702ce6a7bad4b9',
};
