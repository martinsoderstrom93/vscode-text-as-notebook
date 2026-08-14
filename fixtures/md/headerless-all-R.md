Fit a linear model in R.

```R
model <- lm(y ~ x, data = df)
```

Then inspect the coefficients.

```R
summary(model)$coefficients
```
