/**
 * Compile-time agreement between the hand-written node interfaces (nodes.ts)
 * and the data specs (specs.ts). Never run, never shipped; checked by
 * `pnpm typecheck`. Each `Assert<Equal<...>>` fails to compile when a node
 * interface and its spec disagree on the set of prop names or on which of
 * them are required.
 */
import type { BodyNode, NodeBase, ScreenNode } from './nodes'
import type { COMMON_NODE_PROPS, NODE_SPECS } from './specs'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T

type AnyNode = BodyNode | ScreenNode
type Specs = typeof NODE_SPECS

type NodeFor<K extends AnyNode['type']> = Extract<AnyNode, { type: K }>
// The common props (`NodeBase`) are described once, in COMMON_NODE_PROPS.
type PropsOf<N> = Exclude<keyof N, 'type' | keyof NodeBase>
type RequiredKeys<N> = {
  [P in keyof N]-?: object extends Pick<N, P> ? never : P
}[keyof N]
type SpecRequired<K extends keyof Specs> = {
  [P in keyof Specs[K]['props']]: Specs[K]['props'][P] extends { required: true } ? P : never
}[keyof Specs[K]['props']]

// The specs cover exactly the node types of the schema.
export type SameNodeTypes = Assert<Equal<keyof Specs, AnyNode['type']>>

// Per node: same prop names, same required set.
export type NamesAgree = Assert<
  Equal<
    { [K in keyof Specs]: Equal<keyof Specs[K]['props'], PropsOf<NodeFor<K>>> }[keyof Specs],
    true
  >
>
export type RequiredAgree = Assert<
  Equal<
    {
      [K in keyof Specs]: Equal<
        SpecRequired<K>,
        Exclude<RequiredKeys<NodeFor<K>>, 'type' | keyof NodeBase>
      >
    }[keyof Specs],
    true
  >
>

// The common props: same names, none required, carried by every body node and
// not by the screen.
type Common = typeof COMMON_NODE_PROPS
export type CommonNamesAgree = Assert<Equal<keyof Common, keyof NodeBase>>
export type CommonNoneRequired = Assert<
  Equal<{ [P in keyof Common]: Common[P]['required'] }[keyof Common], false>
>
export type CommonNotRequiredOnNodes = Assert<Equal<RequiredKeys<NodeBase>, never>>
export type EveryBodyNodeHasCommon = Assert<BodyNode extends NodeBase ? true : false>
export type ScreenHasNoCommon = Assert<Equal<Extract<keyof ScreenNode, keyof NodeBase>, never>>
