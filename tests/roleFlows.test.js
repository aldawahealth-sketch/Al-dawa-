import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose"; import bcrypt from "bcryptjs"; import { spawn } from "child_process";
const rs = await MongoMemoryReplSet.create({ replSet: { count: 1 } }); const uri = rs.getUri("proof");
const PORT=5077, B=`http://127.0.0.1:${PORT}/api`;
const srv = spawn("node",["server.js"],{env:{...process.env,MONGO_URI:uri,PORT:String(PORT),JWT_SECRET:"proof_jwt_0123456789abcdefghijklmnopqrstuv"}});
let log=""; srv.stdout.on("data",d=>log+=d); srv.stderr.on("data",d=>log+=d);
for(let i=0;i<120;i++){try{if((await fetch(B+"/health")).ok)break}catch{} await new Promise(r=>setTimeout(r,500));}
if(!(await fetch(B+"/health").then(r=>r.ok).catch(()=>false))){console.error(log);process.exit(1);}
await mongoose.connect(uri);
const User=(await import("../models/User.js")).default;
const pw=await bcrypt.hash("Password123!",10);
const mk=(n,role)=>User.create({name:n,email:n+"@t.local",password:pw,role,emailVerified:true});
for (const [n,r] of [["adm","admin"],["doc","doctor"],["labA","laboratory"],["labB","laboratory"],["labC","laboratory"],["pat","patient"],["pat2","patient"]]) await mk(n,r);
const ids={},tk={};
for (const n of ["adm","doc","labA","labB","labC","pat","pat2"]) { const j=await (await fetch(B+"/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:n+"@t.local",password:"Password123!"})})).json(); tk[n]=j.token; ids[n]=String((await User.findOne({email:n+"@t.local"}))._id); }
const call=async(m,u,who,body)=>{const f=body instanceof FormData; const r=await fetch(B+u,{method:m,headers:{Authorization:"Bearer "+tk[who],...(f||!body?{}:{"Content-Type":"application/json"})},body:body?(f?body:JSON.stringify(body)):undefined}); let j={}; try{j=await r.json()}catch{} return [r.status,j];};
const pdf=()=>new Blob([Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\n"),Buffer.alloc(300,37),Buffer.from("\n%%EOF\n")])],{type:"application/pdf"});
const up=(lab,pid,orderId)=>{const f=new FormData(); f.append("patientId",pid); f.append("testName","CBC"); if(orderId)f.append("orderId",orderId); f.append("report",pdf(),"a.pdf"); return call("POST","/lab/results",lab,f);};
const date=new Date(Date.now()+3*864e5).toISOString().slice(0,10);
const slot=async(lab,t)=>(await call("POST","/lab/slots",lab,{date,time:t,capacity:5}))[1].slot._id;
const sA=await slot("labA","10:00"), sB=await slot("labB","11:00"), sC=await slot("labC","12:00");
const [pc,pj]=await call("POST","/admin/plans","adm",{name:"P",price:800,doctorFee:120,commissionRate:0.125,laboratoryIds:[]});
await mongoose.connection.collection("plans").updateOne({},{$set:{active:true,approvalStatus:"approved"}});
const planId=pj.plan._id;
const order=async(p,s)=>{const [c,j]=await call("POST","/patients/orders",p,{planId,slotId:s}); if(c>=300) console.log("order",c,j.message); return j.order._id;};
const O=async id=>mongoose.connection.collection("laborders").findOne({_id:new mongoose.Types.ObjectId(id)});
const W=async n=>{const w=await mongoose.connection.collection("wallets").findOne({key:"user:"+ids[n]}); return w?{pending:w.pendingBalance/100,available:w.availableBalance/100}:null};
const svc=await import("../utils/walletService.js");
await svc.ensureUserWallet(ids.pat,"patient");
await svc.adminAdjustWallet({targetUser:await User.findById(ids.pat),amountPiast:200000,reason:"seed",actor:{id:ids.adm,name:"a",role:"admin"},requestKey:"seed1"});

await svc.ensureUserWallet(ids.pat2,"patient"); await svc.adminAdjustWallet({targetUser:await User.findById(ids.pat2),amountPiast:500000,reason:"seed",actor:{id:ids.adm,name:"a",role:"admin"},requestKey:"seed2"});
console.log("\n[1] تحويل طلب مدفوع لمعمل آخر");
const o1=await order("pat",sA);
console.log("pay",(await call("POST",`/wallet/pay-order/${o1}`,"pat"))[0],"labA",await W("labA"));
await call("PATCH",`/admin/patients/${ids.pat}/assign-doctor`,"adm",{doctorId:ids.doc});
await call("PATCH",`/admin/orders/${o1}/intervene`,"adm",{action:"change_doctor",doctorId:ids.doc,reason:"x"});
console.log("change_lab",(await call("PATCH",`/admin/orders/${o1}/intervene`,"adm",{action:"change_lab",laboratoryId:ids.labB,newSlotId:sB,reason:"x"}))[0]);
for(const a of ["confirm","attend"]) await call("PATCH",`/lab/orders/${o1}/status`,"labB",{action:a});
const [u1,r1]=await up("labB",ids.pat,o1); const res1=r1.result.id;

console.log("\n[2] حفظ مسودة ثم الرجوع لاحقًا");
await call("POST",`/doctor/results/${res1}/start-review`,"doc");
console.log("draft",(await call("POST",`/doctor/results/${res1}/review`,"doc",{note:"مسودة"}))[0]);
const [,q]=await call("GET","/doctor/queue","doc");
console.log("موجودة في أي قائمة؟",[...q.pending,...q.inProgress,...q.reopened].some(x=>x._id===res1),"| فتحها:",(await call("POST",`/doctor/results/${res1}/start-review`,"doc"))[0]);
const [,d]=await call("POST",`/doctor/results/${res1}/review`,"doc",{note:"final"});
console.log("send via direct API",(await call("PATCH",`/doctor/reviews/${d.review._id}/send`,"doc",{}))[0]);
console.log("order:",(await O(o1)).status,"| labA",await W("labA"),"| labB",await W("labB"),"| doc",await W("doc"));

console.log("\n[3] معمل رفض الطلب يرفع نتيجة للمريض");
const o2=await order("pat2",sC);
await call("PATCH",`/lab/orders/${o2}/status`,"labC",{action:"reject",labNote:"لا"});
console.log("upload after reject:",(await up("labC",ids.pat2))[0]);

console.log("\n[4] مريض بلا طبيب معين");
const o3=await order("pat2",sA);
for(const a of ["confirm","attend"]) await call("PATCH",`/lab/orders/${o3}/status`,"labA",{action:a});
const [,r3]=await up("labA",ids.pat2,o3);
const [,q3]=await call("GET","/doctor/queue","doc");
console.log("order.doctorId:",(await O(o3)).doctorId,"| يراها الطبيب؟",q3.pending.some(x=>x._id===r3.result.id),"| status:",(await O(o3)).status);

console.log("\n[5] تدخلات على طلب مكتمل");
console.log("change_lab on completed:",(await call("PATCH",`/admin/orders/${o1}/intervene`,"adm",{action:"change_lab",laboratoryId:ids.labA,newSlotId:sA,reason:"x"}))[0],"->",(await O(o1)).status);

console.log("\n[6] صلاحيات الأدمن");
console.log("admin creates admin:",(await call("POST","/admin/staff","adm",{name:"z",email:"z@t.local",password:"Password123!",role:"admin"}))[0]);
const z=await User.findOne({email:"z@t.local"});
console.log("deactivate admin:",(await call("PATCH",`/admin/users/${z._id}/status`,"adm",{active:false}))[0]);

console.log("\n[7] عزل الأدوار");
for (const [m,u,w] of [["GET","/admin/users","doc"],["GET","/admin/users","labA"],["GET","/doctor/queue","labA"],["GET","/lab/orders","doc"],["POST","/admin/wallet/adjustments","labA"],["GET",`/results/${res1}/file`,"labC"],["GET",`/results/${res1}/file`,"pat2"],["PATCH",`/lab/orders/${o3}/status`,"labB"],["GET",`/doctor/patients/${ids.pat2}`,"doc"]]) console.log(w,m,u.replace(/[a-f0-9]{24}/,":id"),(await call(m,u,w,m==="GET"?undefined:{action:"confirm"}))[0]);
const fails=[]; const chk=(n,c)=>{console.log(c?"PASS":"FAIL",n); if(!c)fails.push(n);};
chk("labA pending moved", (await W("labA")).pending===580 /* o3 only */);
chk("labB received", (await W("labB")).available===580);
chk("draft result stays in queue", (await (async()=>{const o=await order("pat",sB); for(const a of ["confirm","attend"]) await call("PATCH",`/lab/orders/${o}/status`,"labB",{action:a}); const [,r]=await up("labB",ids.pat,o); await call("POST",`/doctor/results/${r.result.id}/start-review`,"doc"); await call("POST",`/doctor/results/${r.result.id}/review`,"doc",{note:"d"}); const [,q]=await call("GET","/doctor/queue","doc"); const [s]=await call("POST",`/doctor/results/${r.result.id}/start-review`,"doc"); return q.inProgress.some(x=>x._id===r.result.id)&&s===200;})()));
chk("rejected order cannot upload",(await up("labC",ids.pat2))[0]===403);
chk("admin notified: no doctor", await mongoose.connection.collection("notifications").countDocuments({title:"نتيجة بلا طبيب مسؤول"})>0);
const o5=await order("pat2",sA); for(const a of ["confirm","attend"]) await call("PATCH",`/lab/orders/${o5}/status`,"labA",{action:a});
chk("no lab change after service",(await call("PATCH",`/admin/orders/${o5}/intervene`,"adm",{action:"change_lab",laboratoryId:ids.labB,newSlotId:sB,reason:"x"}))[0]===409);
await call("PATCH",`/admin/users/${ids.pat}/profile`,"adm",{name:"new"});
chk("audit before/after",!!(await mongoose.connection.collection("auditlogs").findOne({action:"user.profile_updated"})).changes?.before);
const rec=await svc.reconcileWallets(); chk("wallets reconcile",rec.ok);
console.log("FAILED:",fails.length); if(fails.length)process.exitCode=1;
console.log("\nserver errors:",log.split("\n").filter(l=>/release|refund/i.test(l)&&!/^(GET|POST|PATCH)/.test(l)).slice(0,5));
srv.kill(); await mongoose.disconnect(); await rs.stop(); process.exit();
