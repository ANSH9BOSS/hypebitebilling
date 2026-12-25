type Location = { slug: string; eligible_node_ids: number[] }
type Selection = {
  planIds: string[]
  nodeIds: number[]
  locationSlugs: string[]
  nestIds: number[]
  eggConfigs: { eggId: number; nestId: number; enabled: boolean }[]
}

export function mappingProblem(d: Selection, locations: Location[]) {
  for (const values of [d.planIds, d.nodeIds, d.nestIds, d.locationSlugs, d.eggConfigs.map(e => e.eggId)]) {
    if (!values.length || new Set<string | number>(values).size !== values.length)
      return "Select distinct plans, nodes, locations, nests and eggs."
  }
  const linked = locations.filter(l => d.locationSlugs.includes(l.slug))
  if (linked.length !== d.locationSlugs.length ||
      linked.some(l => !l.eligible_node_ids.some(id => d.nodeIds.includes(id))) ||
      d.nodeIds.some(id => !linked.some(l => l.eligible_node_ids.includes(id))))
    return "Each selected node needs a matching active billing location."
  if (d.nestIds.some(id => !d.eggConfigs.some(e => e.nestId === id && e.enabled)))
    return "Select at least one enabled egg for each nest."
  return null
}

// Both checkout and the worker resolve the same billing location by name or slug.
export const mappingLocationSQL = `(
  CASE WHEN cardinality(m.eligible_location_slugs) > 0 THEN
    EXISTS (SELECT 1 FROM billing_locations l WHERE l.slug = ANY(m.eligible_location_slugs)
      AND (lower(l.name)=lower($2) OR lower(l.slug)=lower($2))
      AND l.enabled AND NOT l.maintenance_mode AND l.eligible_node_ids && m.eligible_node_ids)
  ELSE m.eligible_location_ids='{}'::jsonb OR m.eligible_location_ids ? $2 END
)`
