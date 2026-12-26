import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { buildSectionPathRollup, buildSectionSubjectRollup } from "../pages/tests/TestResult";

const quantile = (samples, q) => [...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*q)-1];
const question = (i, n, mode) => ({
  id: i+1, sectionPath: `Paper ${i%4} / Part ${i%29} / Leaf ${mode === "wide" ? i : i%16}`,
  section: `Part ${i%29}`, subject: ["Math","English","Hindi","Reasoning"][i%4],
  userAnswer: i%5===0? null : i%4, correctOption: i%2,
  marks: i%7===0 ? null : 2, negativeMarks: .5,
  timeTaken: i%9===0? 7 : 0, score: i%11===0? 0 : undefined,
});
function fixture(n,mode) {
 const questions = Array.from({length:n},(_, i)=>question(i,n,mode));
 const sectionTimers={Math:10,English:20,Hindi:0,Reasoning:null};
 for (const q of questions) { if(q.id%3===0) sectionTimers[q.sectionPath]=q.id%100; }
 return {questions, sectionTimers, totalQuestions:n, attemptId:501, score:17, answeringTimeSeconds:123};
}
it("benchmarks real recorded path/subject rollups and produces deterministic equality hashes", () => {
 const reports=[];
 for (const mode of ["wide","normal"]) for(const n of [100,1000,3000]) {
   const input=fixture(n,mode);
   for(const [name,fn] of [["path",buildSectionPathRollup],["subject",buildSectionSubjectRollup]]) {
     const first=fn(input);
     // actual code paths (including score/time/missing markers and insertion order)
     const hash=createHash("sha256").update(JSON.stringify(first)).digest("hex");
     for(let i=0;i<3;i++) fn(input);
     const samples=[];
     for(let i=0;i<12;i++){
       const t=performance.now();const rows=fn(input);samples.push(performance.now()-t);
       expect(createHash("sha256").update(JSON.stringify(rows)).digest("hex")).toBe(hash);
     }
     expect(input.score).toBe(17);expect(input.attemptId).toBe(501);
     reports.push({mode,n,name,rows:first.length,hash,samples,p50:quantile(samples,.5),p95:quantile(samples,.95)});
   }
 }
 writeFileSync(process.env.LEARNER_ROLLUP_OUT,JSON.stringify(reports,null,2));
},180000);
