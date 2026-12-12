import numpy as np
FS=50.0
def load(k):
    a=np.load(k+'.npy'); t=(a[:,0]-a[0,0])/1000
    tt=np.arange(0,t[-1],1/FS)
    xyz=np.stack([np.interp(tt,t,a[:,i]) for i in (1,2,3)],1)
    return tt,xyz
def bandpass(x,lo,hi):
    n=len(x); f=np.fft.rfftfreq(n,1/FS); X=np.fft.rfft(x-x.mean())
    X[(f<lo)|(f>hi)]=0; return np.fft.irfft(X,n)
def pca1(xyz):
    d=xyz-xyz.mean(0); w,v=np.linalg.eigh(np.cov(d.T)); return d@v[:,-1], w[::-1]/w.sum()
def spec(x,lo=0.3,hi=3.0):
    n=len(x); win=np.hanning(n); f=np.fft.rfftfreq(n*4,1/FS); P=np.abs(np.fft.rfft((x-x.mean())*win,n*4))**2
    m=(f>=lo)&(f<=hi); return f[m],P[m]
def windows(xyz,W=6.0,step=1.0,lo=0.33,hi=2.5):
    """per window: dominant cadence freq (autocorr), periodicity, energy"""
    n=int(W*FS); s=int(step*FS); out=[]
    for i in range(0,len(xyz)-n+1,s):
        seg=xyz[i:i+n]-xyz[i:i+n].mean(0)
        w,v=np.linalg.eigh(np.cov(seg.T)); p=seg@v[:,-1]
        p=bandpass(p,lo*0.7,4)
        en=p.std()
        ac=np.correlate(p,p,'full')[n-1:]; ac=ac/(ac[0]+1e-9)
        lags=np.arange(n)/FS; m=(lags>=1/hi)&(lags<=1/lo)
        j=np.argmax(np.where(m,ac,-9)); 
        # refine with parabola
        if 0<j<n-1: d=(ac[j-1]-ac[j+1])/(2*(ac[j-1]-2*ac[j]+ac[j+1])+1e-12); lag=(j+d)/FS
        else: lag=j/FS
        # half-period guard: if ac at 2*lag also strong and ac at lag/2.. prefer fundamental
        out.append(((i+n/2)/FS, 1/lag, ac[j], en))
    return np.array(out)
def windows2(xyz,W=6.0,step=1.0,lo=0.33,hi=2.5,top=2.5,guard=0.8):
    n=int(W*FS); s=int(step*FS); out=[]
    for i in range(0,len(xyz)-n+1,s):
        seg=xyz[i:i+n]-xyz[i:i+n].mean(0)
        seg=np.stack([bandpass(seg[:,c],lo*0.7,top) for c in range(3)],1)
        w,v=np.linalg.eigh(np.cov(seg.T)); p=seg@v[:,-1]
        en=p.std()
        ac=np.correlate(p,p,'full')[n-1:]; ac=ac/(ac[0]+1e-9)
        lags=np.arange(n)/FS; m=(lags>=1/hi)&(lags<=1/lo)
        j=int(np.argmax(np.where(m,ac,-9)))
        # fundamental guard: a half-cycle match means the true revolution is at 2x lag
        if 2*j<n and lags[2*j]<=1/lo and ac[2*j]>guard*ac[j]: 
            k=2*j-3+int(np.argmax(ac[2*j-3:2*j+4])); j=k
        if 0<j<n-1: d=(ac[j-1]-ac[j+1])/(2*(ac[j-1]-2*ac[j]+ac[j+1])+1e-12); lag=(j+d)/FS
        else: lag=j/FS
        out.append(((i+n/2)/FS,1/lag,ac[j],en))
    return np.array(out)
def count(w,acmin=0.5,emin=0.8):
    ped=(w[:,2]>acmin)&(w[:,1]>=0.33)&(w[:,1]<=2.5)&(w[:,3]>emin)
    return (w[:,1]*ped).sum(),ped
