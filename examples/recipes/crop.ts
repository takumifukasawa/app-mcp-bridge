// crop.ts, in the window: a handler that checks its params itself, beside its own rules
import { apiParamProblems, createApiError, type ApiMethodSpec } from 'app-mcp-bridge/contract';

export const CROP_SET: ApiMethodSpec<'photo'> = {
  name: 'crop.set',
  target: 'photo',
  traits: { access: 'write', undo: 'app', effects: [] },
  summary: 'Crop the open photo to a width in pixels. One undo step.',
  params: {
    type: 'object',
    required: ['width'],
    properties: { width: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
  },
  result: { type: 'object' },
};

export const photo = { width: 4000, dragging: false }; // stands for the app's own state

export function setCrop(params: unknown) {
  if (photo.dragging) throw createApiError('busy', 'the user is dragging the crop'); // comes first
  const problems = apiParamProblems(CROP_SET, params);
  const { width } = (params ?? {}) as { width: number }; // a number only without problems
  if (problems.length === 0 && width > photo.width)
    problems.push({ path: ['width'], message: `width must be at most ${photo.width}, the photo` });
  if (problems[0])
    throw createApiError('invalid', problems[0].message, {
      path: problems[0].path,
      paramProblems: problems,
    });
  return { width };
}
