import AuditLog from '../models/AuditLog.js';
export async function writeAudit(req,action,entityType='',entityId='',details='',changes=null){
 try { await AuditLog.create({actorId:req.user?._id||null,actorName:req.user?.name||'',actorRole:req.user?.role||'',action,entityType,entityId:String(entityId||''),details:String(details||'').slice(0,1000),ip:req.ip||'',changes}); } catch(error) { console.error('Audit log error:',error.message); }
}
