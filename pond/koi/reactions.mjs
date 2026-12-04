// Local motion of the koi that ate. The camera and other fish stay steady.
export const durations={rice:1.65,disco:7.5,spicy:4.7,bubble:6,blossom:6,comet:6,voxel:8};
const tau=2*Math.PI;
export function react(f,t,reduced){
  f.kick=f.steer=f.roll=f.pitch=f.yaw=f.lift=f.tail=0;
  const a=t-f.ateAt,d=durations[f.meal];
  if(!(a>=0&&a<d))return;
  const edge=Math.min(1,a/.075,(d-a)/.45),sign=f.id%2?-1:1,w=(hz)=>Math.sin(tau*hz*a),early=Math.exp(-1.65*a);
  let boost=0,steer=0,roll=0,pitch=0,yaw=0,lift=0,tail=0;
  switch(f.meal){
    case 'rice': {const nod=Math.sin(Math.PI*Math.min(1,a/.50))**2;
      pitch=-.24*nod+.07*w(2.1)*early;tail=5*early;boost=.72*Math.exp(-4*(a-.56)**2);yaw=.14*w(2.2)*early;break;}
    case 'disco': {const beat=tau*a/.45;
      boost=.54+.62*(.5+.5*Math.cos(beat));steer=.46*Math.sin(beat/2);roll=.26*Math.sin(beat/2);yaw=.22*Math.sin(beat/2);pitch=.065*Math.cos(beat);tail=3.4;break;}
    case 'spicy': {const dash=1-Math.exp(-3*Math.max(0,a-.22));
      boost=.45+dash*(1.3+1.65*Math.exp(-1.1*Math.max(0,a-.65)));steer=.63*w(.82)*sign;
      yaw=.36*w(5)*early;roll=.35*w(4.5)*early+.11*w(.82);tail=5+7*early;break;}
    case 'bubble': {const bob=.5-.5*Math.cos(tau*a*.77);
      pitch=-.20*Math.sin(tau*a*.77);lift=.095*bob-.05;roll=.10*w(.42);boost=.24+.58*bob;tail=2*bob;break;}
    case 'blossom':
      steer=sign*(.65+.26*w(.31));roll=sign*(.20+.09*w(.54));lift=.053*w(.50);boost=.72+.38*w(.5);tail=2;break;
    case 'comet':
      boost=1.55+2.45*Math.exp(-.70*a)+.7*Math.max(0,w(.63));pitch=.11*early;roll=.18*w(.64);tail=6;break;
    case 'voxel': {const stride=(a%0.54)/.54,hop=Math.sin(Math.PI*Math.min(1,stride/.67))**2;
      boost=.30+1.36*hop;yaw=.16*Math.tanh(4*w(.94));roll=.11*Math.tanh(4*w(.94));lift=.058*hop;tail=4.3*hop;break;}
  }
  f.kick=boost*edge*(reduced?.23:1);f.tail=tail*edge*(reduced?.18:1);
  if(!reduced){f.steer=steer*edge;f.pitch=pitch*edge;f.roll=roll*edge;f.yaw=yaw*edge;f.lift=lift*edge;}
}
