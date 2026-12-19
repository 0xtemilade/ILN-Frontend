/** Reject calls to conventionally named mock generators in production code. */
export const noSyntheticDataGenerator = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow synthetic data generators in production modules' },
    schema: [],
    messages: {
      synthetic:
        'Synthetic-data generators must not run in production modules. Link a removal issue for any temporary exception.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          /^generate(?:Mock|Synthetic)/.test(node.callee.name)
        ) {
          context.report({ node, messageId: 'synthetic' });
        }
      },
    };
  },
};
