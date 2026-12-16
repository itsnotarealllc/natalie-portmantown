// Finds the part of a portmanteau that spells the celebrity (local alignment). Returns [start,end) or null.
function hlSpan(text, celeb){
  const a=String(text||'').toLowerCase(), b=String(celeb||'').toLowerCase().replace(/\s*\(.*?\)/g,'').replace(/"/g,'');
  const n=a.length,m=b.length; if(!n||!m) return null;
  const al=c=>/[\p{L}\p{N}]/u.test(c);
  const H=[],D=[]; for(let i=0;i<=n;i++){H.push(new Float64Array(m+1));D.push(new Uint8Array(m+1));}
  let best=0,bi=0,bj=0;
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
    const x=a[i-1],y=b[j-1], eq=x===y||(!al(x)&&!al(y));
    let v=0,d=0;
    const dg=H[i-1][j-1]+(eq?2:-2); if(dg>v){v=dg;d=1;}
    const up=H[i-1][j]-1; if(up>v){v=up;d=2;}
    const lf=H[i][j-1]-1; if(lf>v){v=lf;d=3;}
    H[i][j]=v;D[i][j]=d;
    if(v>best){best=v;bi=i;bj=j;}
  }
  if(best<6) return null;
  let i=bi,j=bj,start=bi;
  while(i>0&&j>0&&D[i][j]){ const d=D[i][j]; if(d===1){start=i-1;i--;j--;} else if(d===2){start=i-1;i--;} else j--; }
  while(start<bi && !al(a[start])) start++;
  return [start,bi];
}
if(typeof module!=='undefined') module.exports=hlSpan;
