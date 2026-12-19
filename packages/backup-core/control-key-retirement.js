// Advisory only: never authorizes or performs key destruction.
export function assessControlKeyRetirement({scope,keyId,version,inventory}={}){
 const blocked=reason=>({eligible:false,reason,destructionAuthorized:false});
 if(!scope||typeof scope.applicationId!=='string'||!scope.applicationId||typeof scope.environment!=='string'||!scope.environment||scope.purpose!=='backup-control-catalog-v1'||typeof keyId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(keyId)||!Number.isSafeInteger(version)||version<1)return blocked('invalid-reference');
 if(!inventory||inventory.complete!==true||inventory.scope?.applicationId!==scope.applicationId||inventory.scope?.environment!==scope.environment||inventory.scope?.purpose!==scope.purpose||!Array.isArray(inventory.dependencies)||inventory.dependencies.length>100000)return blocked('inventory-unverified');
 for(const d of inventory.dependencies){
  if(!d||typeof d.keyId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(d.keyId)||!Number.isSafeInteger(d.version)||d.version<1||!['snapshot','replica','hold','recovery-passport'].includes(d.kind))return blocked('inventory-invalid');
  if(d.keyId===keyId&&d.version===version)return blocked('dependency-present');
 }
 return {eligible:true,reason:'no-reported-dependencies',destructionAuthorized:false};
}
