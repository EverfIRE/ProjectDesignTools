# 向量与旋转

## 向量长度

二维向量 $v=(x,y)$ 的长度是 $\lVert v\rVert=\sqrt{x^2+y^2}$。例如，\(v=(3,4)\) 的长度是 5。

## 平面旋转

在向右为正、向上为正的坐标系中，列向量逆时针旋转 $\theta$ 后的坐标为

$$
\begin{pmatrix} x' \\ y' \end{pmatrix}
=
\begin{pmatrix}
\cos\theta & -\sin\theta \\
\sin\theta &  \cos\theta
\end{pmatrix}
\begin{pmatrix} x \\ y \end{pmatrix}
$$

## 验算

将 $(3,4)$ 逆时针旋转 $90^\circ$ 得到 $(-4,3)$。用 AsciiMath 计算旋转后的长度。

```asciimath
sqrt((-4)^2 + 3^2) = sqrt(16 + 9) = 5
```
