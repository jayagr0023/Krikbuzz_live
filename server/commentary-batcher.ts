type Pending<T>={value:T;resolve:()=>void;reject:(error:unknown)=>void};

export class CommentaryBatcher<T>{
 private pending:Pending<T>[]=[];
 private timer:ReturnType<typeof setTimeout>|undefined;
 private active:Promise<void>|undefined;

 constructor(private readonly processBatch:(items:T[])=>Promise<void>,private readonly batchSize=5,private readonly maxWaitMs=20_000){
  if(batchSize<4||batchSize>6)throw Error('Commentary batch size must be between four and six');
 }

 enqueue(value:T):Promise<void>{
  return new Promise((resolve,reject)=>{
   this.pending.push({value,resolve,reject});
   if(this.pending.length>=this.batchSize&&!this.active)void this.flush();
   else this.schedule();
  });
 }

 async drain(){
  if(this.timer){clearTimeout(this.timer);this.timer=undefined}
  while(this.active||this.pending.length){
   if(this.active)await this.active;
   else await this.flush();
  }
 }

 private schedule(){
  if(this.timer||this.active||!this.pending.length)return;
  this.timer=setTimeout(()=>{this.timer=undefined;void this.flush()},this.maxWaitMs);
 }

 private async flush(){
  if(this.active)return this.active;
  if(this.timer){clearTimeout(this.timer);this.timer=undefined}
  if(!this.pending.length)return;
  const batch=this.pending.splice(0,this.batchSize);
  this.active=(async()=>{
   try{await this.processBatch(batch.map(item=>item.value));for(const item of batch)item.resolve()}
   catch(error){for(const item of batch)item.reject(error)}
   finally{
    this.active=undefined;
    if(this.pending.length>=this.batchSize)void this.flush();
    else this.schedule();
   }
  })();
  await this.active;
 }
}
