import {createRateLimiter} from '@nikitiniu5-21/security-core/rate-limit';
import {ApiError} from './index.js';
// One limiter per application; policy is trusted configuration.
export function createApiRateGuard({applicationId,store,lookupKey,now,limit,windowSeconds}){
 const limiter=createRateLimiter({applicationId,store,lookupKey,now});
 return async function guard(scope){
 if(scope.applicationId!==applicationId)throw new ApiError(403,'forbidden');
 const result=await limiter.consume({scope:'api.request',identity:JSON.stringify([scope.workspaceId,scope.actorId]),limit,windowSeconds});
 if(!result.allowed)throw new ApiError(429,'rate_limited');
 return result;
 };
}
