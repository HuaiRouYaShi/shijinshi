// SPDX-License-Identifier: MIT
// Adapted from promptfoo src/tracing/toolAttributes.ts, commit 4529452320438ad0c46fbe1642c4ab0c8c73533f.
// Copyright (c) Promptfoo 2025. License: ../../public/licenses/promptfoo-MIT.txt.
// Modification: TypeScript types and unused functions/constants removed; tool key tables unchanged.
const TOOL_ATTRIBUTE_FAMILIES = [
    {
        prefix: 'tool',
        nameSuffixes: [
            '.name',
            '_name'
        ],
        argSuffixes: [
            '.args',
            '.arguments',
            '.input',
            '_args',
            '_arguments',
            '_input'
        ],
        extraNameKeys: [
            'tool'
        ]
    },
    {
        prefix: 'function',
        nameSuffixes: [
            '.name',
            '_name'
        ],
        argSuffixes: [
            '.args',
            '.arguments',
            '.input',
            '_args',
            '_arguments'
        ]
    },
    {
        prefix: 'ai.toolCall',
        nameSuffixes: [
            '.name'
        ],
        argSuffixes: [
            '.args',
            '.arguments',
            '.input'
        ]
    },
    {
        prefix: 'gen_ai.tool',
        nameSuffixes: [
            '.name'
        ],
        argSuffixes: [
            '.args',
            '.arguments',
            '.input'
        ],
        extraArgKeys: [
            'gen_ai.tool.call.args',
            'gen_ai.tool.call.arguments'
        ]
    },
    {
        prefix: 'agent.tool',
        nameSuffixes: [
            '_name'
        ],
        argSuffixes: [
            '.args',
            '.arguments',
            '.input'
        ],
        extraNameKeys: [
            'agent.tool',
            'agent.toolName'
        ]
    },
    {
        prefix: 'codex.mcp',
        argSuffixes: [
            '.args',
            '.arguments',
            '.input'
        ],
        extraNameKeys: [
            'codex.mcp.tool'
        ]
    }
];
export const TOOL_NAME_ATTRIBUTE_KEYS = TOOL_ATTRIBUTE_FAMILIES.flatMap((family)=>[
        ...(family.nameSuffixes ?? []).map((suffix)=>`${family.prefix}${suffix}`),
        ...family.extraNameKeys ?? []
    ]);
export const TOOL_ARGUMENT_ATTRIBUTE_KEYS = [
    ...TOOL_ATTRIBUTE_FAMILIES.flatMap((family)=>[
            ...(family.argSuffixes ?? []).map((suffix)=>`${family.prefix}${suffix}`),
            ...family.extraArgKeys ?? []
        ]),
    'args',
    'arguments',
    'input'
];
