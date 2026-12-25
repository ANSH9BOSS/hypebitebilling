import { expect, it } from "vitest"
import { mappingProblem } from "../server/lib/mapping-selection.ts"

const d = {
  planIds: ["pluto", "mars"], nodeIds: [2,3], locationSlugs: ["delhi","mumbai"],
  nestIds: [1,17], eggConfigs: [{eggId:3,nestId:1,enabled:true},{eggId:7,nestId:17,enabled:true}],
}
const locations = [{slug:"delhi",eligible_node_ids:[1,2]},{slug:"mumbai",eligible_node_ids:[3]}]
it("supports multiple complete mappings",()=>expect(mappingProblem(d,locations)).toBeNull())
it("rejects uncovered nodes",()=>expect(mappingProblem({...d,nodeIds:[2,3,4]},locations)).toBeTruthy())
it("rejects unrelated locations",()=>expect(mappingProblem({...d,nodeIds:[2]},locations)).toBeTruthy())
it("rejects duplicate eggs",()=>expect(mappingProblem({...d,eggConfigs:[...d.eggConfigs,...d.eggConfigs]},locations)).toBeTruthy())
it("rejects nests without an enabled egg",()=>expect(mappingProblem({...d,nestIds:[1,17,18]},locations)).toBeTruthy())
