"""Géométrie de la maison de démonstration, dans le repère du bâtiment (mètres, Z vers le haut).

`P` associe chaque fichier IFC à ses objets : (classe IFC, nom, (sommets, triangles), couleur, transparence).
`l93` convertit un point du repère du bâtiment en Lambert-93 (EPSG:2154) avec l'altitude NGF.
Utilisé par generer_ifc.py et generer_nuage.py.
"""
import math
# Building frame: x along the facade, turned 25 degrees on the Lambert-93 grid.
E0,N0,H0=652310.718,6862414.637,42.0; TH=math.radians(25)
def l93(p): x,y,z=p; return (E0+x*math.cos(TH)-y*math.sin(TH), N0+x*math.sin(TH)+y*math.cos(TH), H0+z)
F=[(0,2,1),(0,3,2),(4,5,6),(4,6,7),(0,1,5),(0,5,4),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,0,4),(3,4,7)]
def box(x0,x1,y0,y1,z0,z1):
    return ([(x0,y0,z0),(x1,y0,z0),(x1,y1,z0),(x0,y1,z0),(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)],F)
def merge(parts):
    V=[];T=[]
    for v,f in parts: T+=[tuple(i+len(V) for i in t) for t in f]; V+=v
    return V,T
def wall(axis,a0,a1,b0,b1,z0,z1,holes=()):
    """Wall along axis, split around holes (start,end,zlow,zhigh)."""
    cuts=sorted({a0,a1,*[h[0] for h in holes],*[h[1] for h in holes]}); parts=[]
    def add(s,e,l,h):
        if h-l>1e-9: parts.append(box(s,e,b0,b1,l,h) if axis=='x' else box(b0,b1,s,e,l,h))
    for s,e in zip(cuts,cuts[1:]):
        hole=[h for h in holes if h[0]<=s+1e-9 and h[1]>=e-1e-9]
        if hole: add(s,e,z0,hole[0][2]); add(s,e,hole[0][3],z1)
        else: add(s,e,z0,z1)
    return merge(parts)
def prism(poly,y0,y1):  # vertical polygon (x,z) swept along y
    n=len(poly); V=[(x,y0,z) for x,z in poly]+[(x,y1,z) for x,z in poly]
    T=[(0,i,i+1) for i in range(1,n-1)]+[(n,n+i+1,n+i) for i in range(1,n-1)]
    for i in range(n): j=(i+1)%n; T+=[(i,n+i,n+j),(i,n+j,j)]
    return V,T
def prismx(poly,x0,x1):  # vertical polygon (y,z) swept along x
    V,T=prism(poly,x0,x1); return [(y,x,z) for x,y,z in V],[(a,c,b) for a,b,c in T]
W,D,t=12.0,8.0,0.3; g0,g1,f1,f2=0.0,3.0,3.25,6.0
gs=[(1.2,3.2,0.9,2.4),(5.2,6.4,0.0,2.3),(8.6,10.8,0.9,2.4)]; gn=[(1.5,3.0,0.9,2.4),(7.0,10.5,0.0,2.4)]; ge=[(3.0,5.0,0.9,2.4)]
us=[(1.2,3.2,4.15,5.5),(5.0,6.6,4.15,5.5),(8.6,10.8,4.15,5.5)]; un=[(1.5,3.0,4.15,5.5),(8.0,9.5,4.15,5.5)]; ue=[(3.0,5.0,4.15,5.5)]
def ring(z0,z1): return [box(0,W,0,D,z0,z1)]
green,grey,red,blue,cream,slate,brick,glass,white,wood=(.45,.66,.36),(.62,.62,.62),(.80,.25,.20),(.16,.45,.80),(.96,.80,.30),(.36,.22,.55),(.55,.30,.22),(.55,.85,.95),(.97,.97,.97),(.45,.28,.14)
def opening(axis,h,c):  # frame and pane filling a hole exactly
    s,e,l,u=h; k=.08; d=(c-.07,c+.07)
    mk=(lambda a,b,zl,zh,w=d: box(a,b,w[0],w[1],zl,zh)) if axis=='x' else (lambda a,b,zl,zh,w=d: box(w[0],w[1],a,b,zl,zh))
    return merge([mk(s,e,l,l+k),mk(s,e,u-k,u),mk(s,s+k,l+k,u-k),mk(e-k,e,l+k,u-k)]), mk(s+k,e-k,l+k,u-k,(c-.015,c+.015))
S,N,WW,EE='x','x','y','y'
def openings():
    out=[]
    for ax,hs,c,n in [('x',gs,.15,'Sud RDC'),('x',gn,D-.15,'Nord RDC'),('y',ge,W-.15,'Est RDC'),('x',us,.15,'Sud étage'),('x',un,D-.15,'Nord étage'),('y',ue,W-.15,'Est étage')]:
        for i,h in enumerate(hs):
            f,p=opening(ax,h,c); door=h[2]==0 and ax=='x' and h[0]==5.2
            out.append(('IfcWindow',f'{n} {i+1} - cadre',f,white,0)); out.append(('IfcDoor' if door else 'IfcWindow',f'{n} {i+1} - '+('porte' if door else 'vitrage'),p,wood if door else glass,0 if door else .55))
    return out
o=.6; sl=2.6/(D/2)  # gable roof along x; eaves overhang
th=.22; ry=lambda y: f2+ (y if y<=D/2 else D-y)*sl
def roof():
    half=lambda s: [(-o,f2-o*sl),(D/2,f2+2.6),(D/2,f2+2.6+th),(-o,f2-o*sl+th)] if s else [(D/2,f2+2.6),(D+o,f2-o*sl),(D+o,f2-o*sl+th),(D/2,f2+2.6+th)]
    return [('IfcRoof','Pan sud',prismx(half(1),-o,W+o),slate,0),('IfcRoof','Pan nord',prismx(half(0),-o,W+o),slate,0),('IfcChimney','Cheminée',box(9.2,10.0,5.2,6.0,ry(6.0)+th*.2,9.4),brick,0)]
gable=lambda x0,x1: prismx([(0,f2),(D,f2),(D/2,f2+2.6)],x0,x1)
P={
 '01-terrain-lambert93':[('IfcSlab','Terrain',merge([box(-9,21,-9,0,-.6,-.15),box(-9,21,8,17,-.6,-.15),box(-9,0,0,8,-.6,-.15),box(12,21,0,8,-.6,-.15)]),green,0),('IfcSlab','Dalle de rez-de-chaussée',box(0,W,0,D,-.6,0),grey,0),('IfcSlab','Allée',box(5.0,6.6,-9,0,-.15,-.05),(.8,.76,.66),0)],
 '02-murs-sud-nord-cc49':[('IfcWall','Mur sud RDC',wall('x',0,W,0,t,g0,g1,gs),red,0),('IfcWall','Mur nord RDC',wall('x',0,W,D-t,D,g0,g1,gn),red,0)],
 '03-murs-est-ouest-utm31n':[('IfcWall','Mur ouest RDC',wall('y',t,D-t,0,t,g0,g1),blue,0),('IfcWall','Mur est RDC',wall('y',t,D-t,W-t,W,g0,g1,ge),blue,0)],
 '04-etage-lambert93-pivote-mm':[('IfcSlab','Plancher étage',box(0,W,0,D,g1,f1),grey,0),('IfcWall','Mur sud étage',wall('x',0,W,0,t,f1,f2,us),cream,0),('IfcWall','Mur nord étage',wall('x',0,W,D-t,D,f1,f2,un),cream,0),('IfcWall','Mur ouest étage',wall('y',t,D-t,0,t,f1,f2),cream,0),('IfcWall','Mur est étage',wall('y',t,D-t,W-t,W,f1,f2,ue),cream,0),('IfcWall','Pignon ouest',gable(0,t),cream,0),('IfcWall','Pignon est',gable(W-t,W),cream,0)],
 '05-toiture-cc50':roof(),
 '06-menuiseries-coordonnees-absolues':openings(),
}
